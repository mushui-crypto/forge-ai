import { restoreDialogFocus } from '@/components/ui/dialog-focus'
import {useEffect,useState} from 'react'
import {Dialog} from 'radix-ui'
import {apiClient,ApiClientError} from '@/api/client'
import {Button} from '@/components/ui/button'
import {Select} from '@/components/ui/select'
import './workflow-output-cards.css'

type Card = {id:string;name:string}
const newCard='new-card'

function requestError(cause:unknown,fallback:string){
  if(!(cause instanceof ApiClientError))return fallback
  if(cause.status===401)return '登录已过期，请重新登录。'
  if(cause.status>=500)return cause.requestId?`${fallback} 请求编号 ${cause.requestId}。`:fallback
  return cause.message||fallback
}
type Source = {canvasId:string;revision:number;ids:string[]} | {items:{executionId:string;outputId:string}[]}

export function CanvasOutputCardDialog({projectId,source,onClose,onAdded,opener,fallbackFocus}:{
  projectId:string;source:Source;opener:HTMLElement|null;fallbackFocus?:()=>HTMLElement|null;onClose:()=>void;onAdded:(id:string)=>void
}){
  const canvas='canvasId' in source
  const count=canvas?source.ids.length:source.items.length
  const root=`/api/v1/projects/${encodeURIComponent(projectId)}/workflows/output-cards` as const
  const [cards,setCards]=useState<Card[]>([])
  const [target,setTarget]=useState(newCard)
  const [name,setName]=useState('')
  const [busy,setBusy]=useState(false)
  const [loading,setLoading]=useState(true)
  const [error,setError]=useState('')
  const [loadError,setLoadError]=useState('')
  const [retry,setRetry]=useState(0)
  const creating=target===newCard
  const submitDisabled=busy||loading||!!loadError||(creating&&!name.trim())
  useEffect(()=>{
    const controller=new AbortController()
    async function load(){
      const items:Card[]=[]
      let after:string|null=null
      try{
        do{
          const result:{items:Card[];nextAfter:string|null}=await apiClient.get(
            `${root}${after?`?after=${encodeURIComponent(after)}`:''}`,controller.signal)
          items.push(...result.items)
          after=result.nextAfter
        }while(after)
        if(!controller.signal.aborted)setCards(items)
      }catch(cause){
        if(!controller.signal.aborted)setLoadError(requestError(cause,'读取卡片失败。'))
      }finally{
        if(!controller.signal.aborted)setLoading(false)
      }
    }
    void load()
    return ()=>controller.abort()
  },[root,retry])
  return <Dialog.Root open onOpenChange={open=>{if(!open&&!busy)onClose()}}>
    <Dialog.Portal>
      <Dialog.Overlay className="server-project-overlay"/>
      <Dialog.Content className="server-card server-project-dialog output-card-dialog"
        onCloseAutoFocus={event=>restoreDialogFocus(event,opener,fallbackFocus?.())}>
        <Dialog.Title>添加到 Output Card</Dialog.Title>
        <Dialog.Description>已选 {count} 项</Dialog.Description>
        <form className="output-card-asset-form" onSubmit={async event=>{
          event.preventDefault()
          if(submitDisabled)return
          setBusy(true)
          setError('')
          try{
            const section=canvas?'canvas-items':'workflow-items'
            const saved=await apiClient.post<Card>(creating?`${root}/${section}`:`${root}/${encodeURIComponent(target)}/${section}`,{
              ...(canvas?{canvasId:source.canvasId,expectedCanvasRevision:source.revision,objectIds:source.ids}:{items:source.items}),
              ...(creating?{name:name.trim()}:{})
            })
            onAdded(saved.id)
          }catch(cause){
            const code=cause instanceof ApiClientError?cause.code:''
            setError(code==='CANVAS_REVISION_CONFLICT'?'画布已更新。关闭窗口后重新选择。':
              code==='CANVAS_OUTPUT_UNAVAILABLE'?'请选择已保存的图片或文本。':requestError(cause,'添加失败，请重试。'))
          }finally{setBusy(false)}
        }}>
          <label>目标卡片<Select label="目标卡片" value={target} disabled={busy||loading||!!loadError} onValueChange={setTarget}
            options={[{value:newCard,label:'新建卡片'},...cards.map(card=>({value:card.id,label:card.name}))]}/></label>
          {creating&&<label>卡片名称<input value={name} maxLength={160} disabled={busy} onChange={event=>setName(event.target.value)}/></label>}
          {loading&&<p role="status">正在读取卡片…</p>}
          {(loadError||error)&&<p role="alert">{loadError||error}</p>}
          <div className="output-card-toolbar">
            {loadError&&<Button type="button" className="ui-button" onClick={()=>{setLoadError('');setLoading(true);setRetry(value=>value+1)}}>重新读取</Button>}
            <Dialog.Close asChild><Button type="button" className="ui-button" disabled={busy}>取消</Button></Dialog.Close>
            <Button className="ui-button primary" type="submit" disabled={submitDisabled}>{busy?'正在添加…':'添加到草稿'}</Button>
          </div>
        </form>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}

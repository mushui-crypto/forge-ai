import {useState} from 'react'
import {Dialog} from 'radix-ui'
import {apiClient} from '@/api/client'
import {Button} from '@/components/ui/button'
import {restoreDialogFocus} from '@/components/ui/dialog-focus'

export type FixtureOptions={
  definitionId:string;definitionRevision:number;compatible:boolean;
  ports:{nodeId:string;portId:string;name:string;required:boolean}[];
  versions:{assetId:string;versionId:string;name:string;versionNumber:number}[]
}
type Confirmation={id:string;nodeCount:number;definitionRevision:number;cost:0;expiresAt:string}
export type ProductionApiPath=`/api/v1/${string}`
export const runError=(error:unknown)=>error instanceof Error?error.message:'执行请求失败。'

export function ProductionFixtureDialog({path,taskTitle,options,opener,onClose,onStarted}:{
  path:ProductionApiPath;taskTitle:string;options:FixtureOptions;opener:HTMLElement|null
  onClose:()=>void;onStarted:(executionId:string)=>void
}){
  const [selected,setSelected]=useState<Record<string,string>>({})
  const [confirmed,setConfirmed]=useState<Confirmation|null>(null)
  const [pending,setPending]=useState(false)
  const [error,setError]=useState('')
  const portKey=(port:FixtureOptions['ports'][number])=>JSON.stringify([port.nodeId,port.portId])
  const missing=options.ports.some(port=>port.required&&!selected[portKey(port)])

  async function submit(){
    setPending(true);setError('')
    try{
      if(confirmed){
        const result=await apiClient.post<{executionId:string}>(path,{confirmationId:confirmed.id})
        onStarted(result.executionId)
        return
      }
      const inputs=options.ports.flatMap(port=>{
        const version=options.versions.find(item=>item.versionId===selected[portKey(port)])
        return version?[{nodeId:port.nodeId,portId:port.portId,assetId:version.assetId,versionId:version.versionId}]:[]
      })
      setConfirmed(await apiClient.post<Confirmation>(`${path}/preflight`,{inputs}))
    }catch(error){setError(runError(error))}
    finally{setPending(false)}
  }

  return <Dialog.Root open onOpenChange={open=>{if(!open&&!pending)onClose()}}>
    <Dialog.Portal>
      <Dialog.Overlay className="server-project-overlay"/>
      <Dialog.Content className="server-card server-project-dialog production-run-dialog" onCloseAutoFocus={event=>restoreDialogFocus(event,opener)}>
        <Dialog.Title>确认 Fixture 执行</Dialog.Title>
        <Dialog.Description>{taskTitle} · Workflow v{options.definitionRevision} · 零费用</Dialog.Description>
        <form className="server-form" onSubmit={event=>{event.preventDefault();void submit()}}>
          {!options.ports.length&&<p>此 Workflow 无需额外素材。</p>}
          {options.ports.map(port=><label key={portKey(port)}>{port.nodeId} / {port.name}{port.required?'（必需）':''}
            <select value={selected[portKey(port)]??''} disabled={pending||!!confirmed} onChange={event=>setSelected({...selected,[portKey(port)]:event.target.value})}>
              <option value="">选择固定素材版本</option>{options.versions.map(asset=><option key={asset.versionId} value={asset.versionId}>{asset.name} · v{asset.versionNumber}</option>)}
            </select>
          </label>)}
          {confirmed&&<p role="status">预检通过 · {confirmed.nodeCount} 个节点 · 费用 {confirmed.cost}</p>}
          {error&&<p className="server-error" role="alert">{error}</p>}
          <div className="production-action-row">
            <Dialog.Close asChild><Button type="button" variant="outline" className="ui-button" disabled={pending}>关闭</Button></Dialog.Close>
            {confirmed&&<Button type="button" variant="outline" className="ui-button" disabled={pending} onClick={()=>{setConfirmed(null);setError('')}}>重新预检</Button>}
            <Button type="submit" className="ui-button primary" disabled={pending||missing}>{pending?'处理中…':confirmed?'确认并运行':'执行预检'}</Button>
          </div>
        </form>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}

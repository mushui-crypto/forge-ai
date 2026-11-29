import {ModalDialog, ModalHeader, ModalBody, ModalFooter} from '@/components/ui/modal'
import {useEffect,useId,useRef,useState} from 'react'
import {PackageCheck,PackagePlus} from 'lucide-react'
import {Dialog} from 'radix-ui'
import {apiClient,ApiClientError} from '@/api/client'
import {Button} from '@/components/ui/button'
import {
  readTextPromotionIntent,submitTextPromotion,textOutputPromotionPath,textPromotionStorageKey,writeTextPromotionIntent,
  type PromotedAsset,type TextPromotionIntent,
} from './promotion-intent'

export function CanvasTextPromotion({projectId,actorId,runId,outputId,workflowName,finishedAt,onOpenAsset,onDialogOpenChange,iconOnly=false,sourceLabel='来源流程'}:{
  projectId:string;actorId:string;runId:string;outputId:string;workflowName:string;finishedAt?:string;onOpenAsset?:(target:PromotedAsset)=>void
  onDialogOpenChange?:(open:boolean)=>void;iconOnly?:boolean;sourceLabel?:string
}){
  const route=textOutputPromotionPath(projectId,runId,outputId)
  const storageKey=textPromotionStorageKey(actorId,route)
  const formId=useId()
  const [open,setOpen]=useState(false)
  const [source,setSource]=useState<{scope:string;name?:string;completedAt?:string}>()
  const sourceScope=JSON.stringify([actorId,projectId,runId])
  useEffect(()=>{
    if(!open)return
    const controller=new AbortController()
    void apiClient.get<{definition?:{name?:string};execution:{completedAt?:string}}>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/workflows/executions/${encodeURIComponent(runId)}`,controller.signal)
      .then(value=>{if(!controller.signal.aborted)setSource({scope:sourceScope,name:value.definition?.name,completedAt:value.execution.completedAt})})
      .catch(()=>{/* The saved source remains server-validated by the promotion endpoint. */})
    return ()=>controller.abort()
  },[open,projectId,runId,sourceScope])
  const sourceName=source?.scope===sourceScope?source.name??workflowName:workflowName
  const sourceTime=source?.scope===sourceScope?source.completedAt??finishedAt:finishedAt
  const [draftName,setName]=useState<string>()
  const name=draftName??(workflowName.trim()||'文本结果').slice(0,160)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [intent,setIntent]=useState<TextPromotionIntent|null>(()=>{
    try{return readTextPromotionIntent(sessionStorage,storageKey)}
    catch{return null}
  })
  const submitting=useRef(false)
  const completed=intent?.assetId&&intent.versionId?{assetId:intent.assetId,versionId:intent.versionId}:null

  async function submit(){
    if(submitting.current||completed||(!intent&&!name.trim()))return
    submitting.current=true
    setBusy(true)
    setError('')
    let command:TextPromotionIntent
    try{
      // Re-read the shared receipt before creating a key, including after a React remount.
      command=readTextPromotionIntent(sessionStorage,storageKey)??{key:crypto.randomUUID(),name:name.trim()}
      if(command.assetId&&command.versionId){
        setIntent(command);setOpen(false);onDialogOpenChange?.(false);submitting.current=false;setBusy(false);return
      }
      writeTextPromotionIntent(sessionStorage,storageKey,command)
      setIntent(command)
    }catch{
      setError('无法读取或保存恢复记录，请检查浏览器存储。')
      submitting.current=false
      setBusy(false)
      return
    }
    try{
      const result=await submitTextPromotion(route,outputId,command)
      const confirmed={...command,...result}
      setIntent(confirmed)
      // The original command remains recoverable if updating the local receipt fails.
      try{writeTextPromotionIntent(sessionStorage,storageKey,confirmed)}catch{/* keep the original command */}
      setOpen(false)
      onDialogOpenChange?.(false)
    }catch(reason){
      if(reason instanceof ApiClientError){
        if(reason.code==='VALIDATION'&&reason.status===422){
          try{
            sessionStorage.removeItem(storageKey)
            setIntent(null)
          }catch{/* keep the original intent if storage is unavailable */}
          setError('资产名称无效，请修改后重试。')
        }else if(reason.code==='INVALID_OUTPUT'){
          setError('源文本不可读取，资产未保存。')
        }else if([401,403,404].includes(reason.status)){
          setError('输出不可用，或当前账号没有保存权限。')
        }else if(reason.code==='IDEMPOTENCY_CONFLICT'){
          setError('原保存命令已发生冲突，请重新打开结果核对。')
        }else setError('保存未确认。请用原命令重试。')
      }else setError('保存未确认。请用原命令重试。')
    }finally{
      submitting.current=false
      setBusy(false)
    }
  }

  if(completed&&iconOnly)return <>
    <span className="sr-only" role="status">资产保存成功</span>
    {onOpenAsset?<Button type="button" size="icon-sm" variant="outline" aria-label="查看资产" title="查看资产"
      onClick={()=>onOpenAsset(completed)}><PackageCheck aria-hidden="true"/></Button>:
      <PackageCheck aria-hidden="true" size={16}/>}
  </>

  if(completed)return <div className="execution-actions">
    <span role="status">资产保存成功</span>
    {onOpenAsset&&<Button variant="outline" onClick={()=>onOpenAsset(completed)}>查看资产</Button>}
  </div>

  const triggerLabel=intent?'恢复保存':'保存为资产'
  const dialog = <ModalDialog open={open} onOpenChange={next=>{if(!submitting.current){setOpen(next);onDialogOpenChange?.(next)}}} trigger={iconOnly?<Button type="button" size="icon-sm" variant="outline"
    aria-label={triggerLabel} title={triggerLabel} data-canvas-asset-action><PackagePlus aria-hidden="true"/></Button>:
    <Button variant="outline">{triggerLabel}</Button>} size="md" busy={busy} contentClassName="server-card server-project-dialog output-card-dialog output-card-scroll-dialog output-card-promotion-dialog canvas-text-promotion-dialog"
    onEscapeKeyDown={event=>{if(submitting.current)event.preventDefault()}}
    onInteractOutside={event=>{if(submitting.current)event.preventDefault()}}>
    <ModalHeader title="保存为资产" className="output-card-dialog-header"/>
    <ModalBody>
      <form id={formId} className="output-card-dialog-body output-card-asset-form" onSubmit={event=>{event.preventDefault();void submit()}}>
        <label>资产名称<input required maxLength={160} readOnly={busy||Boolean(intent)}
          value={intent?.name??name} onChange={event=>setName(event.target.value)}/></label>
        <dl className="canvas-promotion-source">
          <div><dt>{sourceLabel}</dt><dd>{sourceName}</dd></div>
          {sourceTime&&<div><dt>生成时间</dt><dd><time dateTime={sourceTime}>{new Date(sourceTime).toLocaleString('zh-CN')}</time></dd></div>}
        </dl>
      </form>
    </ModalBody>
    <ModalFooter className="output-card-dialog-footer">
      {error&&<p role="alert">{error}</p>}
      <Dialog.Close asChild><Button type="button" variant="outline" disabled={busy}>取消</Button></Dialog.Close>
      <Button type="submit" form={formId} disabled={busy||!(intent?.name??name).trim()}>
        {busy?'正在保存…':intent?'重试原命令':'确认保存'}
      </Button>
    </ModalFooter>
  </ModalDialog>
  return iconOnly ? dialog : <div className="execution-actions">{dialog}</div>
}

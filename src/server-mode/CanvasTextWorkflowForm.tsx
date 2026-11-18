import {useEffect,useRef,useState} from 'react'
import {ApiClientError,apiClient} from '@/api/client'
import {Select} from '@/components/ui/select'
import {Button} from '@/components/ui/button'
import type {ConnectionCanvas} from '@/services/workflow/canvas-connections'

type Capability={enabled:false}|{enabled:true;model:string;imageModel?:string;maxPromptBytes:number}
type CreateTextWorkflow={prompt:string;expectedCanvasRevision:number;model?:string}
type SavedTextWorkflow={definitionId:string;canvas:ConnectionCanvas}

export function CanvasTextWorkflowForm({projectId,canvasId,revision,ready,isSavePending,onSaved,onReload,onOpenGraph,initialSave}:{
  projectId:string;canvasId:string;revision:number;ready:boolean;isSavePending:()=>boolean
  onSaved:(value:SavedTextWorkflow)=>Promise<void>;onReload:()=>Promise<void>
  onOpenGraph?:()=>void
  initialSave?:(prompt:string,key:string,model?:string)=>Promise<SavedTextWorkflow>
}){
  const path=`/api/v1/projects/${encodeURIComponent(projectId)}/canvases/${encodeURIComponent(canvasId)}/workflow-authoring/text` as const
  const capabilityPath=initialSave?`/api/v1/canvas-drafts/${encodeURIComponent(canvasId)}/capabilities` as const:path
  const disclosure=useRef<HTMLDetailsElement>(null)
  const pending=useRef<{key:string;body:CreateTextWorkflow}|null>(null)
  const submitting=useRef(false)
  const [capability,setCapability]=useState<Capability|null>(null)
  const [capabilityError,setCapabilityError]=useState(false)
  const [readAttempt,setReadAttempt]=useState(0)
  const [kind,setKind]=useState('text')
  const [prompt,setPrompt]=useState('')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [conflict,setConflict]=useState(false)
  useEffect(()=>{
    const abort=new AbortController()
    void apiClient.get<Capability>(capabilityPath,abort.signal).then(value=>{
      if(!abort.signal.aborted)setCapability(value)
    }).catch(()=>{
      if(!abort.signal.aborted)setCapabilityError(true)
    })
    return ()=>abort.abort()
  },[capabilityPath,readAttempt])
  if(capability?.enabled===false||(!capability&&!capabilityError))return null
  const tooLong=capability?.enabled&&new TextEncoder().encode(prompt).length>capability.maxPromptBytes
  const canSave=Boolean(capability?.enabled&&ready&&!busy&&!conflict&&(pending.current||(prompt.trim()&&!tooLong)))

  const model=capability?.enabled&&kind==='image'?capability.imageModel:undefined
  async function submit(){
    if(!canSave||submitting.current||isSavePending())return
    submitting.current=true
    setBusy(true)
    setError('')
    const intent=pending.current??{key:crypto.randomUUID(),body:{prompt,expectedCanvasRevision:revision,...(model?{model}:{})}}
    pending.current=intent
    try{
      const saved=initialSave?await initialSave(intent.body.prompt,intent.key,intent.body.model):await apiClient.post<SavedTextWorkflow>(path,intent.body,intent.key)
      pending.current=null
      setPrompt('')
      if(disclosure.current)disclosure.current.open=false
      await onSaved(saved)
    }catch(cause){
      if(cause instanceof ApiClientError&&(cause.retryable||cause.code==='INVALID_RESPONSE')){
        setError('保存结果尚未确认。请使用原命令核对。')
      }else{
        pending.current=null
        const changed=cause instanceof ApiClientError&&cause.status===409
        setConflict(changed)
        setError(changed?'画布已更新，请重新读取。':'无法创建 Workflow，请检查权限和提示词。')
      }
    }finally{
      submitting.current=false
      setBusy(false)
    }
  }

  return <details ref={disclosure} className="canvas-execution">
    <summary>{capability?.enabled&&capability.imageModel?'新建生成 Workflow':'新建文本 Workflow'}</summary>
    <div className="canvas-execution-body">
      {capabilityError&&<div role="alert">
        <p>无法读取 Workflow 能力。</p>
        <Button type="button" onClick={()=>{setCapabilityError(false);setReadAttempt(value=>value+1)}}>重试读取</Button>
      </div>}
      {capability?.enabled&&<form onSubmit={event=>{event.preventDefault();void submit()}}>
        {capability.imageModel&&<label className="canvas-field">模型
          <Select label="选择生成模型" value={kind} disabled={busy||Boolean(pending.current)} onValueChange={setKind}
            options={[{value:'text',label:`文本 · ${capability.model}`},{value:'image',label:`图片 · ${capability.imageModel}`}]}/>
        </label>}
        <label className="canvas-field">提示词
          <textarea value={prompt} onChange={event=>setPrompt(event.target.value)} readOnly={busy||Boolean(pending.current)} rows={3} />
        </label>
        {tooLong&&<p role="status">提示词最多 {capability.maxPromptBytes} UTF-8 字节。</p>}
        {error&&<p className="execution-error" role="alert">{error}</p>}
        <div className="execution-actions">
          {onOpenGraph&&<Button type="button" variant="outline" data-canvas-workflow-graph disabled={!ready||busy||Boolean(pending.current)}
            onClick={()=>{if(!isSavePending())onOpenGraph()}}>打开流程编辑器</Button>}
          {conflict?<Button type="button" disabled={busy} onClick={async()=>{
            setBusy(true)
            try{await onReload();setConflict(false);setError('')}
            catch{setError('无法重新读取画布。')}
            finally{setBusy(false)}
          }}>重新读取画布</Button>:<Button type="submit" disabled={!canSave}>
            {busy?'正在保存…':pending.current?'确认保存结果':'创建并绑定'}
          </Button>}
        </div>
      </form>}
    </div>
  </details>
}

import {lazy,Suspense,useRef,useState} from 'react'
import {Dialog} from 'radix-ui'
import {PenLine,Plus} from 'lucide-react'
import {Button} from '@/components/ui/button'
import {apiClient} from '@/api/client'
import type {WorkflowDefinitionV2} from '@/infrastructure/repository/domain'
import './workflow-management.css'

const WorkflowDefinitionEditor=lazy(()=>import('./WorkflowDefinitionEditor').then(module=>({default:module.WorkflowDefinitionEditor})))

export function CanvasWorkflowEditorButton({projectId,canvasId,ready,selection,iconOnly=false,bindToCanvas=true,label,prepare,onSaved}:{
  projectId:string;canvasId:string;ready:boolean;iconOnly?:boolean;bindToCanvas?:boolean;label?:string;selection?:{id:string;revision:number}
  prepare:()=>Promise<number>;onSaved:(id:string)=>Promise<void>
}){
  const [visible,setVisible]=useState(false)
  const [revision,setRevision]=useState<number|null>(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const dialog=useRef<HTMLDivElement>(null)
  const opener=useRef<HTMLButtonElement>(null)
  const root=`/api/v1/projects/${encodeURIComponent(projectId)}/workflows` as const
  const [definition,setDefinition]=useState<WorkflowDefinitionV2>()
  const savedRevision=useRef<{id:string;revision:number}|null>(null)
  function close(){setVisible(false);setRevision(null);setError('')}
  async function create(){
    setBusy(true)
    setError('')
    try{
      const canvasRevision=await prepare()
      const last=savedRevision.current
      const selectedRevision=selection&&last?.id===selection.id?Math.max(selection.revision,last.revision):selection?.revision
      const current=selection?await apiClient.get<WorkflowDefinitionV2>(`${root}/definitions/${encodeURIComponent(selection.id)}?revision=${selectedRevision}`):undefined
      if(current&&current.schemaVersion!==2)throw Error('当前 Workflow 版本无法在画布编辑。')
      setDefinition(current)
      setRevision(canvasRevision)
      setVisible(true)
    }
    catch(cause){setError(cause instanceof Error?cause.message:'无法新建 Workflow。')}
    finally{setBusy(false)}
  }
  const title=selection?'编辑 Workflow':'新建 Workflow'
  const Icon=selection?PenLine:Plus
  return <Dialog.Root open={visible} onOpenChange={value=>{if(!value&&!busy)close()}}>
    <Button ref={opener} type="button" variant={iconOnly?'ghost':'outline'} size={iconOnly?'icon-sm':'default'} aria-label={label??(iconOnly?title:undefined)} title={iconOnly?title:undefined} data-canvas-workflow-graph disabled={!ready||busy}
      onClick={()=>void create()}>{iconOnly?<Icon size={16} aria-hidden="true"/>:busy?'正在打开…':selection?'编辑 Workflow':'新建 Workflow'}</Button>
    {error&&<p className="canvas-workflow-action-error" role="alert">{error}</p>}
    {visible&&<Dialog.Portal>
      <Dialog.Overlay className="workflow-manager-overlay"/>
      <Dialog.Content ref={dialog} className={`workflow-manager-dialog${revision!==null?' workflow-canvas-editor':''}`} aria-describedby={undefined}
        onEscapeKeyDown={event=>{
          if(revision===null)return
          event.preventDefault()
          const cancel=dialog.current?.querySelector<HTMLButtonElement>('[data-workflow-cancel]')
          if(cancel)cancel.click()
          else close()
        }}
        onPointerDownOutside={event=>{if(revision!==null)event.preventDefault()}}
        onCloseAutoFocus={event=>{
          if(opener.current&&!opener.current.disabled){event.preventDefault();opener.current.focus()}
        }}>
        {revision!==null&&<Suspense fallback={<>
          <header><Dialog.Title>{title}</Dialog.Title></header>
          <p className="workflow-manager-dialog-body" role="status">正在载入编辑器…</p>
        </>}><WorkflowDefinitionEditor root={root} definition={definition} inDialog
          canvasTarget={bindToCanvas?{id:canvasId,revision}:undefined} onCancel={close}
          onSaved={value=>{
            savedRevision.current={id:value.id,revision:value.revision}
            setBusy(true)
            close()
            void onSaved(value.id)
              .catch(()=>setError('Workflow 已保存，画布刷新失败。请刷新后执行。'))
              .finally(()=>{
                setBusy(false)
                requestAnimationFrame(()=>opener.current?.focus({preventScroll:true}))
              })
          }} renderCreation={({cancel,graph,inspector})=><>
            <header><Dialog.Title>{definition?'编辑 Workflow':'新建 Workflow'}</Dialog.Title>{cancel}</header>
            <div className="workflow-manager-dialog-body workflow-management">
              <div className="d02-columns">
                <section className="server-card d02-list" aria-label="Workflow 画布">{graph}</section>
                <section className="server-card workflow-detail-card" aria-label="节点编辑" tabIndex={0}>{inspector}</section>
              </div>
            </div>
          </>}/></Suspense>}
      </Dialog.Content>
    </Dialog.Portal>}
  </Dialog.Root>
}

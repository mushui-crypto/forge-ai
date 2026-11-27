import {ProductionBatches,ProductionBatchStatus,ProductionTaskToggle} from '@/server-mode/ProductionBatches'
import {createPortal} from 'react-dom'
import {PlanTaskAgent} from './PlanTaskAgent'
import {Input,Textarea} from '@/components/ui/text-field'
import {Disclosure} from '@/components/ui/disclosure'
import {MaterialThumbnail} from '@/server-mode/MaterialThumbnail'
import {ProductionTaskRuns} from '@/server-mode/ProductionTaskRuns'
import {PlanAssetPicker,PlanWorkflowPicker} from './PlanAssetPicker'
import {useEffect,useRef,useState} from 'react'
import {Dialog,DropdownMenu} from 'radix-ui'
import {ChevronDown,ChevronRight,GripVertical,MoreHorizontal,Pencil,Plus} from 'lucide-react'
import {apiClient} from '@/api/client'
import {Button} from '@/components/ui/button'
import {InlineName} from '@/components/ui/inline-name'
import {DirectorReply,MarkdownPreview} from '@/components/artifact/DirectorReply'
import {snapAxis} from './selection-geometry'
import {stageGeometry} from '@/production/domain'
import type {CanvasPlan,PlanGroup,ProductionTask} from '@/production/domain'
import {ProductionResults} from '@/server-mode/ProductionResults'
import './production-board.css'

type Op=Record<string,unknown>
type Selected={planId:string;taskId?:string;addTo?:string;version?:number}
const message=(e:unknown)=>e instanceof Error?e.message:'保存失败，请重试。'

export function ProductionBoard({onReturnToPlan,statusHost,projectId,canvasId,zoom,canEdit,onPlans,onLocate,onSelectTask,selectedNodes,onSelectNode,onRemoveNode,refreshVersion,onMoveNodes}:{onReturnToPlan:(plan:CanvasPlan)=>void;statusHost:HTMLElement|null;onSelectTask:(planId:string,taskId:string)=>void;selectedNodes:string[];onSelectNode:(id:string,shift:boolean,keep?:boolean)=>void;onMoveNodes:(id:string,dx:number,dy:number)=>Promise<void>;
  onRemoveNode:(planId:string,groupId?:string,taskId?:string)=>void;refreshVersion:number;onLocate:(id:string)=>void;onPlans:(plans:CanvasPlan[])=>void;projectId:string;canvasId:string;zoom:number;canEdit:boolean}){
  const base=`/api/v1/projects/${encodeURIComponent(projectId)}/production-plans` as const
  const path=`${base}/canvas/${encodeURIComponent(canvasId)}` as const
  const [plans,setPlans]=useState<CanvasPlan[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const [selected,setSelected]=useState<Selected|null>(null),[epoch,setEpoch]=useState(0)
  const [batchEnabled,setBatchEnabled]=useState(false)
  const [selection,setSelection]=useState<{planId:string;revision:number;ids:string[]}|null>(null)
  const [batchPanel,setBatchPanel]=useState<typeof selection>(null)
  const statusKey=`forge-production-batch:${projectId}:${canvasId}`
  const [activeBatch,setActiveBatch]=useState<{planId:string;revision:number;id:string}|null>(null)
  useEffect(()=>{
    try{const value=JSON.parse(sessionStorage.getItem(statusKey)??'null')
      setActiveBatch(value&&typeof value.id==='string'&&typeof value.planId==='string'&&Number.isSafeInteger(value.revision)?value:null)
    }catch{setActiveBatch(null)}
  },[statusKey])
  const panelPlan=plans.find(p=>p.id===batchPanel?.planId&&p.head_revision===batchPanel.revision)
  const overviewDrag=useRef<{pointer:number;x:number;y:number}|null>(null)
  const latest=useRef<CanvasPlan[]>([])
  const returnToPlan=useRef<CanvasPlan|null>(null)
  const layoutWrites=useRef(Promise.resolve())
  function updateLayout(planId:string,groupId:string,layout:Partial<Pick<PlanGroup,'x'|'y'|'collapsed'>>){
    const write=layoutWrites.current.then(async()=>{
      const current=latest.current.find(p=>p.id===planId)
      if(!current)throw Error('规划已不可用。')
      const result=await apiClient.post<{draftVersion:number}>(path,{action:'patch',planId,expectedDraftVersion:current.draft_version,ops:[{action:'group.layout',id:groupId,...layout}]})
      const next=latest.current.map(p=>p.id!==planId||p.draft_version>result.draftVersion?p:{...p,draft_version:result.draftVersion,draft:{...p.draft,board:{...p.draft.board,groups:p.draft.board.groups.map(g=>g.id===groupId?{...g,...layout}:g)}}})
      setSelected(selection=>selection?.planId===planId&&selection.version===current.draft_version?{...selection,version:result.draftVersion}:selection)
      latest.current=next
      setPlans(next)
      onPlans(next)
    })
    layoutWrites.current=write.catch(()=>{setEpoch(n=>n+1)})
    return write
  }
  useEffect(()=>{
    const refresh=(event:Event)=>{
      const scope=(event as CustomEvent).detail
      if(scope?.projectId===projectId&&scope.canvasId===canvasId)setEpoch(n=>n+1)
    }
    window.addEventListener('forge-production-plan-refresh',refresh)
    return ()=>window.removeEventListener('forge-production-plan-refresh',refresh)
  },[projectId,canvasId])
  useEffect(()=>{
    const abort=new AbortController()
    let timer:ReturnType<typeof setTimeout>
    async function read(){
      try{const data=await apiClient.get<{plans:CanvasPlan[];productionBatchEnabled?:boolean}>(path,abort.signal)
        if(!abort.signal.aborted){setBatchEnabled(data.productionBatchEnabled===true);const next=data.plans.map(p=>latest.current.find(local=>local.id===p.id&&local.draft_version>p.draft_version)??p);latest.current=next;setPlans(next);onPlans(next)}
      }catch(e){if(!abort.signal.aborted){setError(message(e))}}
      finally{if(!abort.signal.aborted)timer=setTimeout(read,latest.current.some(p=>Object.values(p.results??{}).some(r=>r.attempts?.some(a=>['queued','running'].includes(a.state))))?2000:20000)}
    }
    void read()
    return ()=>{abort.abort();clearTimeout(timer)}
  },[path,epoch,onPlans,refreshVersion])
  async function save(plan:CanvasPlan,ops:Op[],version=plan.draft_version){
    if(busy)return false
    setBusy(true);setError('')
    try{await apiClient.post(path,{action:'patch',planId:plan.id,expectedDraftVersion:version,ops});return true}
    catch(e){setError(message(e));return false}
    finally{setEpoch(n=>n+1);setBusy(false)}
  }
  const plan=plans.find(p=>p.id===selected?.planId)
  const task=plan?.draft.tasks.find(t=>t.id===selected?.taskId)
  function closePlanDialog(target=plan){
    returnToPlan.current=target??null
    setSelected(null)
  }
  async function pin(assetId:string,versionId:string){
    if(!plan||!task||busy)return
    setBusy(true);setError('')
    try{await apiClient.post(path,{action:'patch',planId:plan.id,expectedDraftVersion:plan.draft_version,pin:{taskId:task.id,assetId,versionId}})}
    catch(e){setError(message(e))}finally{setBusy(false);setEpoch(n=>n+1)}
  }
  return <div className="pp-board"  onPointerDown={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()} onKeyDown={e=>{
    const deleting=e.key==='Delete'||e.key==='Backspace'
    if(!deleting||!(e.target instanceof HTMLElement&&e.target.hasAttribute('data-plan-node-handle')))e.stopPropagation()
  }}>
    {error&&<p className="pp-error" role="alert">{error} <Button onClick={()=>{setError('');setEpoch(n=>n+1)}}>重新读取</Button></p>}
    {plans.map(p=><div key={p.id} data-production-plan={p.id}>
      <div data-plan-node={p.id} className={`pp-overview ${selectedNodes.includes(p.id)?'pp-selected':''}`} style={{left:p.draft.board.x+50,top:p.draft.board.y+68}}>
      <Button variant="ghost" className="pp-overview-open" data-plan-node-handle={p.id} onClick={e=>{if(e.detail===0){onSelectNode(p.id,e.shiftKey);if(!e.shiftKey)setSelected({planId:p.id})}}} onPointerDown={event=>{
        if(event.button!==0)return
        event.preventDefault()
        onSelectNode(p.id,event.shiftKey,true)
        if(event.shiftKey)return
        overviewDrag.current={pointer:event.pointerId,x:event.clientX,y:event.clientY}
        event.currentTarget.setPointerCapture(event.pointerId)
      }} onPointerUp={event=>{
        const start=overviewDrag.current
        overviewDrag.current=null
        if(!start||event.pointerId!==start.pointer)return
        const dx=event.clientX-start.x,dy=event.clientY-start.y
        if(Math.hypot(dx,dy)>3)void onMoveNodes(p.id,dx/zoom,dy/zoom).catch(error=>setError(message(error)))
      }} onLostPointerCapture={()=>{overviewDrag.current=null}} onDoubleClick={()=>setSelected({planId:p.id})}>
        <strong>{p.title}</strong><span>{p.draft.board.goal}</span><small>双击阅读完整规划 ↗</small>
      </Button>
      {batchEnabled&&p.head_revision&&canEdit&&<Button size="sm" variant="ghost" className="pp-overview-history" onClick={()=>setBatchPanel({planId:p.id,revision:p.head_revision!,ids:[]})}>生产记录</Button>}
      </div>
      {p.draft.board.groups.map(group=><Stage selectedNode={selectedNodes.includes(p.id+':'+group.id)} selectNode={(shift,keep)=>onSelectNode(p.id+':'+group.id,shift,keep)} moveNode={selectedNodes.length>1?(dx,dy)=>onMoveNodes(p.id+':'+group.id,dx,dy):undefined} removeNode={task=>onRemoveNode(p.id,group.id,task)} key={group.id} projectId={projectId} plan={p} group={group} zoom={zoom} canEdit={canEdit} batch={batchEnabled&&canEdit&&p.head_revision?{
          selected:selection?.planId===p.id&&selection.revision===p.head_revision?selection.ids:[],
          toggle:id=>setSelection(last=>{const ids=last?.planId===p.id&&last.revision===p.head_revision?last.ids:[]
            return {planId:p.id,revision:p.head_revision!,ids:ids.includes(id)?ids.filter(value=>value!==id):[...ids,id]}}),
          open:ids=>setBatchPanel({planId:p.id,revision:p.head_revision!,ids})
        }:undefined} updateLayout={layout=>updateLayout(p.id,group.id,layout)}
        onOpen={target=>{if(target.taskId)onSelectTask(p.id,target.taskId);setSelected({...target,version:p.draft_version})}} save={ops=>save(p,ops)}/>)}
    </div>)}
    {selection?.ids.length&&plans.some(p=>p.id===selection.planId&&p.head_revision===selection.revision)?createPortal(<div role="toolbar" aria-label="已选制作任务" className="pp-selection-bar">
      <span>已选 {selection.ids.length} 项</span><Button onClick={()=>setBatchPanel(selection)}>预检所选任务</Button><Button variant="ghost" onClick={()=>setSelection(null)}>清除选择</Button>
    </div>,document.body):null}
    {statusHost&&batchEnabled&&activeBatch&&!batchPanel&&!selection?.ids.length&&plans.some(p=>p.id===activeBatch.planId&&p.head_revision===activeBatch.revision)&&createPortal(
      <ProductionBatchStatus key={activeBatch.id} id={activeBatch.id} path={`${base}/${encodeURIComponent(activeBatch.planId)}/revisions/${activeBatch.revision}/batches`}
        onOpen={()=>setBatchPanel({...activeBatch,ids:[]})} onClose={()=>{sessionStorage.removeItem(statusKey);setActiveBatch(null)}}/>,statusHost)}
    <Dialog.Root open={Boolean(panelPlan)} onOpenChange={open=>{if(!open)setBatchPanel(null)}}>
      {panelPlan&&batchPanel&&<Dialog.Portal><Dialog.Overlay className="director-reading-overlay"/><Dialog.Content className="pp-dialog pp-batch-panel" aria-describedby={undefined}>
        <header><Dialog.Title>生产控制</Dialog.Title><Dialog.Close asChild><Button variant="ghost">关闭</Button></Dialog.Close></header>
        <ProductionBatches key={panelPlan.id+batchPanel.revision} projectId={projectId} compact current initialSelection={batchPanel.ids} onStarted={id=>{
            const active={planId:panelPlan.id,revision:batchPanel.revision,id}
            setActiveBatch(active);sessionStorage.setItem(statusKey,JSON.stringify(active));setSelection(null);setBatchPanel(null);setEpoch(n=>n+1)
          }}
          tasks={panelPlan.draft.tasks.filter(t=>panelPlan.results?.[t.id]?.matchesHead)}
          path={`${base}/${encodeURIComponent(panelPlan.id)}/revisions/${batchPanel.revision}/batches`}/>
      </Dialog.Content></Dialog.Portal>}
    </Dialog.Root>
    <Dialog.Root open={Boolean(plan)} onOpenChange={v=>{if(!v)closePlanDialog()}}>
      {plan&&<Dialog.Portal><Dialog.Overlay className="director-reading-overlay"/><Dialog.Content className="pp-dialog" aria-describedby={undefined} onCloseAutoFocus={()=>{
        const target=returnToPlan.current
        returnToPlan.current=null
        if(target)requestAnimationFrame(()=>onReturnToPlan(target))
      }}>
        <header><Dialog.Title>{selected?.addTo?'添加任务':task?.title??plan.title}</Dialog.Title><Dialog.Close asChild><Button variant="ghost">关闭</Button></Dialog.Close></header>
        {error&&<p role="alert">{error}</p>}
        {selected?.addTo?<TaskForm disabled={busy} onSave={async fields=>{
          if(await save(plan,[{action:'task.add',id:crypto.randomUUID(),groupId:selected.addTo,...fields}],selected?.version))closePlanDialog()
        }}/>:task?<>
          {canEdit&&<PlanTaskAgent batchEnabled={batchEnabled} key={'agent:'+task.id} projectId={projectId} plan={plan} task={task} onLocate={id=>{onLocate(id);setSelected(null)}} onPublish={()=>setSelected({planId:plan.id})} onRefresh={()=>setEpoch(n=>n+1)}/>}
          <TaskForm key={task.id} task={task} disabled={busy||!canEdit} onSave={async fields=>{
          if(await save(plan,[{action:'task.update',id:task.id,...fields}],selected?.version))closePlanDialog()
        }}/>
          {canEdit&&<PlanWorkflowPicker projectId={projectId} reference={task.workflowRef} onChange={async reference=>{
            if(busy)return
            setBusy(true);setError('')
            try{await apiClient.post(path,{action:'patch',planId:plan.id,expectedDraftVersion:plan.draft_version,workflow:{taskId:task.id,reference}})}
            catch(e){setError(message(e))}finally{setBusy(false);setEpoch(n=>n+1)}
          }}/>}
          {task.kind==='workflow'&&plan.results?.[task.id]?.matchesHead&&<ProductionTaskRuns projectId={projectId} taskTitle={task.title} current
            path={`${base}/${encodeURIComponent(plan.id)}/revisions/${plan.head_revision}/tasks/${encodeURIComponent(task.id)}/runs`}/>}
          {task.dependsOn.length>0&&<p>前置任务 · {task.dependsOn.map(id=>plan.draft.tasks.find(t=>t.id===id)?.title).join('、')}</p>}
          {plan.draft.board.pins?.filter(p=>p.taskId===task.id).map(p=><p key={p.versionId}>{p.name} v{p.versionNumber} · 原规划 v{p.planRevision} {p.primary?' · 主要成果':<Button disabled={busy} onClick={()=>void pin(p.assetId,p.versionId)}>设为主要成果</Button>}</p>)}
          {plan.draft.board.assetSelections?.some(s=>s.taskId===task.id)&&<Disclosure title="主要成果选择历史"><ol>{plan.draft.board.assetSelections.filter(s=>s.taskId===task.id).map(s=><li key={s.revision}>选择 v{s.revision} · 规划 v{s.planRevision} · {plan.draft.board.pins?.find(p=>p.versionId===s.versionId)?.name} v{plan.draft.board.pins?.find(p=>p.versionId===s.versionId)?.versionNumber}</li>)}</ol></Disclosure>}
          {task.kind==='manual'&&plan.results?.[task.id]?.matchesHead&&<PlanAssetPicker projectId={projectId} disabled={busy||!canEdit} onChoose={pin}/>}
          {task.kind==='manual'&&!plan.results?.[task.id]?.attempts?.length&&plan.results?.[task.id]?.matchesHead&&plan.results[task.id].status!=='已完成'&&<Button disabled={busy||!canEdit} onClick={async()=>{
            setBusy(true);try{await apiClient.post(`${base}/${plan.id}/revisions/${plan.head_revision}/tasks/${encodeURIComponent(task.id)}/completion`,{});setEpoch(n=>n+1)}
            catch(e){setError(message(e))}finally{setBusy(false)}
          }}>确认任务完成</Button>}
          {plan.results?.[task.id]?.primary&&<p>主要成果来自规划 v{plan.results[task.id].primary!.planRevision} · 选择 v{plan.results[task.id].primary!.selectionRevision}</p>}
          {plan.results?.[task.id]?.historyRevisions.filter(rev=>rev!==plan.head_revision).map(rev=><section key={rev}><h3>规划 v{rev} 成果</h3><ProductionResults projectId={projectId} current={false}
            path={`${base}/${plan.id}/revisions/${rev}/tasks/${encodeURIComponent(task.id)}/results`}/></section>)}
          {task.kind==='workflow'&&plan.results?.[task.id]?.published&&plan.head_revision&&canEdit&&<ProductionResults projectId={projectId} current
            path={`${base}/${encodeURIComponent(plan.id)}/revisions/${plan.head_revision}/tasks/${encodeURIComponent(task.id)}/results`}/>}
        </>:<><p>{plan.draft.board.goal}</p>{plan.draft.board.groups.map(g=><section key={g.id}><h3>{g.title}</h3><p>{g.description}</p>
          <ul>{plan.draft.tasks.filter(t=>t.groupId===g.id).map(t=><li key={t.id}><b>{t.title}</b> · {t.instructions} <small>{t.completionCriteria}</small></li>)}</ul></section>)}
          <Disclosure title="原始需求全文"><DirectorReply text={plan.draft.board.source}/></Disclosure>
          {canEdit&&<footer className="pp-dialog-actions">
            <Button variant="ghost" disabled={busy} onClick={()=>void save(plan,[{action:'board.arrange',id:plan.id}])}>重新排列</Button>
            <Button disabled={busy} onClick={async()=>{
            setBusy(true);setError('')
            try{const planPath=`${base}/${encodeURIComponent(plan.id)}` as const
              const detail=await apiClient.get<{briefConfirmed:boolean;draft_version:number}>(planPath)
              if(detail.draft_version!==plan.draft_version)throw Error('规划已更新，请重新读取。')
              let version=detail.draft_version
              if(!detail.briefConfirmed)version=(await apiClient.post<{draftVersion:number}>(`${planPath}/brief`,{expectedDraftVersion:version})).draftVersion
              await apiClient.post(`${planPath}/revisions`,{expectedDraftVersion:version})
              closePlanDialog({...plan,head_revision:(plan.head_revision??0)+1})
            }catch(e){setError(message(e))}finally{setBusy(false);setEpoch(n=>n+1)}
          }}>确认需求并发布版本{(plan.head_revision??0)+1}</Button></footer>}
        </>}
      </Dialog.Content></Dialog.Portal>}
    </Dialog.Root>
  </div>
}

function RemoveMenu({label,onRemove}:{label:string;onRemove:()=>void}){
  return <DropdownMenu.Root><DropdownMenu.Trigger asChild>
    <Button size="icon-xs" variant="ghost" aria-label={label}><MoreHorizontal size={15}/></Button>
  </DropdownMenu.Trigger><DropdownMenu.Portal><DropdownMenu.Content className="canvas-context-menu">
    <DropdownMenu.Item onSelect={onRemove}>删除</DropdownMenu.Item>
  </DropdownMenu.Content></DropdownMenu.Portal></DropdownMenu.Root>
}

function Stage({projectId,plan,group:g,zoom,canEdit,save,onOpen,updateLayout,batch,selectedNode,selectNode,removeNode,moveNode}:{moveNode?: (dx:number,dy:number)=>Promise<void>;selectedNode:boolean;selectNode:(shift:boolean,keep?:boolean)=>void;removeNode:(task?:string)=>void;batch?:{selected:string[];toggle:(id:string)=>void;open:(ids:string[])=>void};updateLayout:(layout:Partial<Pick<PlanGroup,'x'|'y'|'collapsed'>>)=>Promise<void>;projectId:string;plan:CanvasPlan;group:PlanGroup;zoom:number;canEdit:boolean;save:(ops:Op[])=>Promise<boolean>;onOpen:(s:Selected)=>void}){
  const [renaming,rename]=useState(false)
  type Position={x:number;y:number}
  const [position,setPosition]=useState<Position|null>(null)
  const [guides,setGuides]=useState<{x?:number;y?:number}>({})
  const moving=useRef(0)
  const drag=useRef<{pointer:number;start:Position;origin:Position;rect:DOMRect;xs:number[];ys:number[]}|null>(null)
  function dragPosition(e:React.PointerEvent){
    const d=drag.current
    if(!d||e.pointerId!==d.pointer)return
    const dx=e.clientX-d.start.x,dy=e.clientY-d.start.y
    const {left,top,width,height}=d.rect
    const x=snapAxis([left+dx,left+dx+width/2,left+dx+width],d.xs,5)
    const y=snapAxis([top+dy,top+dy+height/2,top+dy+height],d.ys,5)
    return {point:{x:d.origin.x+(dx+x.offset)/zoom,y:d.origin.y+(dy+y.offset)/zoom},guides:{x:x.guide,y:y.guide}}
  }
  async function commitPosition(point:Position){
    const revision=++moving.current
    setPosition(point)
    setFailure('')
    try{if(moveNode)await moveNode(point.x-g.x,point.y-g.y);else await updateLayout(point)}
    catch(error){if(revision===moving.current)setFailure(message(error))}
    finally{if(revision===moving.current&&!drag.current)setPosition(null)}
  }
  const tasks=plan.draft.tasks.filter(t=>t.groupId===g.id)
  const [pending,setPending]=useState<boolean|null>(null),[failure,setFailure]=useState('')
  const sequence=useRef(0)
  const collapsed=pending??g.collapsed
  async function toggle(){
    const value=!collapsed,id=++sequence.current
    setPending(value);setFailure('')
    try{await updateLayout({collapsed:value})}catch(e){if(sequence.current===id)setFailure(message(e))}
    finally{if(sequence.current===id)setPending(null)}
  }
  const geometry=plan.draft.board.layout==='rows'?stageGeometry(tasks.length):null
  return <section onClick={e=>{if(!(e.target as Element).closest('button,input,textarea,[role=menu]'))selectNode(e.shiftKey)}} className={`pp-stage ${selectedNode?'pp-selected':''}`} data-plan-node={plan.id+':'+g.id} data-stage={g.id} style={{width:geometry?.width,left:(position?.x??g.x)+50,top:(position?.y??g.y)+68}}>
    {(guides.x!==undefined||guides.y!==undefined)&&createPortal(<div className="pp-drag-guides" aria-hidden="true">
      {guides.x!==undefined&&<i className="canvas-snap-guide vertical" style={{left:guides.x}}/>}
      {guides.y!==undefined&&<i className="canvas-snap-guide horizontal" style={{top:guides.y}}/>}
    </div>,document.body)}
    <header><Button variant="ghost" size="icon-xs" className="pp-handle" data-plan-node-handle={plan.id+':'+g.id} aria-label={`移动${g.title}`} disabled={!canEdit}
      onKeyDown={e=>{const steps:Record<string,number[]>={ArrowLeft:[-16,0],ArrowRight:[16,0],ArrowUp:[0,-16],ArrowDown:[0,16]}
        const d=steps[e.key];if(d){e.preventDefault();void commitPosition({x:(position?.x??g.x)+d[0],y:(position?.y??g.y)+d[1]})}}}
      onPointerDown={e=>{
        if(e.button!==0||drag.current)return
        e.preventDefault()
        selectNode(e.shiftKey,true)
        if(e.shiftKey)return
        const stage=e.currentTarget.closest('section')!
        const peers=Array.from(stage.closest('.pp-board')!.querySelectorAll('.pp-stage,.pp-overview')).filter(el=>el!==stage).map(el=>el.getBoundingClientRect())
        drag.current={pointer:e.pointerId,start:{x:e.clientX,y:e.clientY},origin:position??{x:g.x,y:g.y},rect:stage.getBoundingClientRect(),
          xs:peers.flatMap(r=>[r.left,r.left+r.width/2,r.right]),ys:peers.flatMap(r=>[r.top,r.top+r.height/2,r.bottom])}
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={e=>{const next=dragPosition(e);if(next){setPosition(next.point);setGuides(next.guides)}}}
      onPointerUp={e=>{
        const d=drag.current,next=dragPosition(e)
        if(!d||!next)return
        drag.current=null
        setGuides({})
        if(e.clientX!==d.start.x||e.clientY!==d.start.y)void commitPosition(next.point)
        else setPosition(null)
      }}
      onLostPointerCapture={e=>{if(drag.current?.pointer===e.pointerId){drag.current=null;setPosition(null);setGuides({})}}}><GripVertical size={16}/></Button>
      <InlineName fill value={g.title} edit={renaming?{label:'阶段名称',maxLength:160,onCancel:()=>rename(false),onCommit:title=>{rename(false);if(title.trim()&&title!==g.title)void save([{action:'group.update',id:g.id,title}])}}:undefined}/>
      {batch&&tasks.length>0&&<Button size="sm" variant="ghost" disabled={tasks.some(t=>!plan.results?.[t.id]?.matchesHead)} onClick={()=>batch.open(tasks.map(t=>t.id))}>执行阶段</Button>}
      {canEdit&&<Button variant="ghost" size="icon-xs" aria-label="重命名阶段" onClick={()=>rename(true)}><Pencil/></Button>}
      <Button disabled={!canEdit} variant="ghost" size="icon-xs" aria-label={collapsed?'展开阶段':'收起阶段'} aria-expanded={!collapsed} onClick={()=>void toggle()}>{collapsed?<ChevronRight/>:<ChevronDown/>}</Button>
      {canEdit&&<RemoveMenu label="阶段操作" onRemove={()=>removeNode()}/>}
    </header>
    <div className="pp-progress">{tasks.filter(t=>plan.results?.[t.id]?.status==='已完成').length} / {tasks.length} 已完成</div>
    {failure&&<p role="alert" className="pp-stage-error">{failure}</p>}
    {!collapsed&&<div className="pp-tasks" data-rows={geometry?true:undefined} style={{gridTemplateColumns:geometry?`repeat(${geometry.columns}, minmax(0,1fr))`:undefined}}>{tasks.map(t=>{const pin=plan.draft.board.pins?.find(p=>p.taskId===t.id&&p.primary),result=plan.results?.[t.id]
      const approval=plan.draft.board.approvedOutputs?.filter(a=>a.taskId===t.id).at(-1)
      const output=approval?result?.attempts?.find(a=>a.runId===approval.runId)?.outputs.find(o=>o.id===approval.outputId):result?.attempts?.[0]?.outputs[0]
      const material=pin?.materialId??result?.primary?.materialId??output?.materialId
      const snippet=result?.primary?.label??output?.preview
      const openTask=()=>onOpen({planId:plan.id,taskId:t.id})
      return <div key={t.id} className="pp-task-card"><Button variant="ghost" data-task={t.id} onClick={openTask}><strong>{t.title}</strong><span>{t.instructions}</span><small>{result?.status??'待制作'}</small>{material&&<MaterialThumbnail projectId={projectId} materialId={material}/>}{(pin||snippet||output?.name)&&<small className="pp-task-preview">{pin?`${pin.name} v${pin.versionNumber}`:snippet?<MarkdownPreview text={snippet}/>:output?.name}</small>}</Button>
        {canEdit&&<div className="pp-task-overflow"><RemoveMenu label="任务操作" onRemove={()=>removeNode(t.id)}/></div>}
        {batch&&result?.matchesHead&&<div className="pp-card-commands"><ProductionTaskToggle label={`选择${t.title}`} checked={batch.selected.includes(t.id)} onToggle={()=>batch.toggle(t.id)}>选择</ProductionTaskToggle><Button size="sm" variant="ghost" onClick={()=>batch.open([t.id])}>执行任务</Button></div>}
        {!batch&&canEdit&&result?.matchesHead&&!result.blocked&&!t.workflowRef&&['待制作','制作失败','待确认'].includes(result.status)&&<Button size="sm" variant="ghost" className="pp-task-action" onClick={openTask}>{result.status==='待确认'?'查看待确认成果':result.status==='制作失败'?'查看执行详情':'交给 Agent 制作'}</Button>}
      </div>})}
      {canEdit&&<Button variant="ghost" size="sm" onClick={()=>onOpen({planId:plan.id,addTo:g.id})}><Plus/>添加任务</Button>}</div>}
  </section>
}

function TaskForm({task,disabled,onSave}:{task?:ProductionTask;disabled:boolean;onSave:(v:Record<string,string>)=>Promise<void>}){
  return <form onSubmit={e=>{e.preventDefault();void onSave(Object.fromEntries([...new FormData(e.currentTarget)].map(([k,v])=>[k,String(v)])))}}>
    {([['title','名称',160],['instructions','需求',2400],['expectedOutput','预期成果',200],['completionCriteria','完成条件',200]] as const).map(([key,label,limit])=><label key={key}>{label}{key==='title'?<Input required name={key} maxLength={limit} defaultValue={task?.[key]} disabled={disabled}/>:<Textarea rows={key==='instructions'?3:2} required name={key} maxLength={limit} defaultValue={task?.[key]} disabled={disabled}/>}</label>)}
    {!disabled&&<Button type="submit" className="ui-button primary">保存任务</Button>}
  </form>
}

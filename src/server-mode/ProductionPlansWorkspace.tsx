import {DangerConfirmation, type DangerAction} from '@/components/ui/danger-confirmation'
import {Select} from '@/components/ui/select'
import {EmptyState} from '@/components/ui/empty-state'
import {RevisionLineagePanel} from './RevisionLineagePanel'
import {ProductionProposals} from './ProductionProposals'
import {ProductionResults} from './ProductionResults'
import {ProductionBatches} from './ProductionBatches'
import {ProductionTaskRuns} from './ProductionTaskRuns'
import {useEffect, useState} from 'react'
import {apiClient} from '@/api/client'
import {Button} from '@/components/ui/button'
import {briefFields, productionPhases, type Phase, type PlanDetail, type PlanRevision, type PlanSummary, type ProductionTask, type WorkflowRef} from '@/production/domain'
import {useWorkflowRead} from './workflow-read'
import './production-plans.css'

type ApiPath = `/api/v1/${string}`
type Material = {materialId:string;originalFileName:string}
type MaterialPage={items:Material[];nextCursor:string|null}
type Candidate = {id:string;name:string;revision:number}
type Props = {projectId:string;userId:string;canEdit:boolean;onAssets:()=>void}

const phases = Object.entries(productionPhases) as [Phase,string][]
const message = (error:unknown) => error instanceof Error ? error.message : '请求失败，请重试。'

function selectedPlan(key:string) {
  try { return sessionStorage.getItem(key) ?? '' } catch { return '' }
}

export function ProductionPlansWorkspace({projectId,userId,canEdit,onAssets}:Props) {
  const route:ApiPath = `/api/v1/projects/${encodeURIComponent(projectId)}/production-plans`
  const selectionKey = `forge-production-plan:${userId}:${projectId}`
  const [plans,setPlans] = useState<PlanSummary[]|null>(null)
  const [selected,setSelected] = useState(()=>selectedPlan(selectionKey))
  const [newTitle,setNewTitle] = useState('')
  const [error,setError] = useState('')
  const [creating,setCreating] = useState(false)
  const [reload,setReload] = useState(0)

  useEffect(()=>{
    const abort = new AbortController()
    apiClient.get<{plans:PlanSummary[]}>(route,abort.signal).then(result=>setPlans(result.plans))
      .catch(reason=>{if(!abort.signal.aborted)setError(message(reason))})
    return ()=>abort.abort()
  },[route,reload])

  function select(id:string) {
    setSelected(id)
    try { sessionStorage.setItem(selectionKey,id) } catch { /* selection is still available during this visit */ }
  }

  async function create() {
    setCreating(true)
    setError('')
    try {
      const result = await apiClient.post<{id:string}>(route,{title:newTitle.trim()})
      const list = await apiClient.get<{plans:PlanSummary[]}>(route)
      setPlans(list.plans)
      setNewTitle('')
      select(result.id)
    } catch(reason) { setError(message(reason)) }
    finally { setCreating(false) }
  }

  const active = plans?.find(plan=>plan.id===selected) ?? plans?.[0]
  return <section className="production-plans" aria-labelledby="production-heading">
    <header className="production-header project-module-header">
      <h2 id="production-heading">制作计划</h2>
      <div className="production-header-controls">
        {plans?.length ? <label>切换计划<select value={active?.id??''} onChange={event=>select(event.target.value)}>
          {plans.map(plan=><option key={plan.id} value={plan.id}>{plan.title}</option>)}
        </select></label> : null}
      {canEdit&&<form onSubmit={event=>{event.preventDefault();void create()}}>
        <label>新计划名称<input value={newTitle} maxLength={160} onChange={event=>setNewTitle(event.target.value)} required/></label>
        <Button type="submit" className="ui-button primary" disabled={creating||!newTitle.trim()}>{creating?'正在创建…':'新建计划'}</Button>
      </form>}
      </div>
    </header>
    {error&&<p role="alert" className="server-error">{error} <Button className="ui-button" onClick={()=>{setError('');setReload(reload+1)}}>重试读取</Button></p>}
    {!plans&&!error&&<p role="status">正在读取制作计划…</p>}
    {plans&&!plans.length&&!error&&<EmptyState title="暂无制作计划"/>}
    {active&&<PlanEditor key={active.id} path={`${route}/${encodeURIComponent(active.id)}`} projectId={projectId} canEdit={canEdit}
      onAssets={onAssets} onChanged={plan=>setPlans(current=>current?.map(item=>item.id===plan.id?plan:item)??null)}/>}
  </section>
}

function PlanEditor({path,projectId,canEdit,onAssets,onChanged}:Omit<Props,'userId'>&{path:ApiPath;onChanged:(plan:PlanSummary)=>void}) {
  const [plan,setPlan] = useState<PlanDetail|null>(null)
  const [draft,setDraft] = useState<PlanDetail['draft']>()
  const [title,setTitle] = useState('')
  const [revisions,setRevisions] = useState<PlanRevision[]>([])
  const [proposalJump,setProposalJump]=useState<{id:string}|null>(null)
  const [history,setHistory] = useState<PlanRevision|null>(null)
  const [materials,setMaterials] = useState<Material[]>([])
  const [materialCursor,setMaterialCursor] = useState<string|null>(null)
  const [loadingMoreMaterials,setLoadingMoreMaterials] = useState(false)
  const [materialError,setMaterialError] = useState('')
  const [candidates,setCandidates] = useState<Candidate[]>([])
  const [after,setAfter] = useState<string|null>(null)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [notice,setNotice] = useState('')
  const [reload,setReload] = useState(0)
  const [materialId,setMaterialId] = useState('')
  const [expandedTasks,setExpandedTasks] = useState<string[]>([])
  const projectRoute:ApiPath = `/api/v1/projects/${encodeURIComponent(projectId)}`
  const canWrite = Boolean(canEdit&&draft)
  const dirty = Boolean(plan && (title!==plan.title||JSON.stringify(draft)!==JSON.stringify(plan.draft)))

  const [confirmation,setConfirmation]=useState<DangerAction|null>(null)
  function confirmChanges(required:boolean,description:string,confirmLabel:string,run:()=>void|Promise<void>){
    if(!required){void run();return}
    setConfirmation({title:confirmLabel+'？',description,confirmLabel,opener:document.activeElement instanceof HTMLElement?document.activeElement:null,run:async()=>{await run()}})
  }
  function receive(next:PlanDetail) {
    setPlan(next)
    setDraft(next.draft)
    setTitle(next.title)
  }

  useEffect(()=>{
    const abort = new AbortController()
    Promise.all([
      apiClient.get<PlanDetail>(path,abort.signal),
      apiClient.get<{revisions:PlanRevision[]}>(`${path}/revisions`,abort.signal),
    ]).then(([next,history])=>{receive(next);setRevisions(history.revisions)})
      .catch(reason=>{if(!abort.signal.aborted)setError(message(reason))})
    return ()=>abort.abort()
  },[path,reload])

  useEffect(()=>{
    if(!canEdit)return
    const abort = new AbortController()
    setMaterials([]);setMaterialCursor(null)
    apiClient.get<MaterialPage>(`${projectRoute}/storage/materials?limit=50`,abort.signal)
      .then(result=>{setMaterials(result.items);setMaterialCursor(result.nextCursor)})
      .catch(reason=>{if(!abort.signal.aborted)setMaterialError(message(reason))})
    apiClient.get<{items:Candidate[];nextAfter:string|null}>(`${projectRoute}/workflows/catalog`,abort.signal)
      .then(result=>{setCandidates(result.items);setAfter(result.nextAfter)})
      .catch(reason=>{if(!abort.signal.aborted)setError(message(reason))})
    return ()=>abort.abort()
  },[projectRoute,canEdit])

  async function loadMoreMaterials(){
    if(!materialCursor||loadingMoreMaterials)return
    const abort=new AbortController();setLoadingMoreMaterials(true)
    try{
      const page=await apiClient.get<MaterialPage>(`${projectRoute}/storage/materials?limit=50&cursor=${encodeURIComponent(materialCursor)}`,abort.signal)
      setMaterials(current=>[...current,...page.items]);setMaterialCursor(page.nextCursor)
    }catch(reason){if(!abort.signal.aborted)setMaterialError(message(reason))}
    finally{if(!abort.signal.aborted)setLoadingMoreMaterials(false)}
  }

  async function perform(work:()=>Promise<void>) {
    setBusy(true)
    setError('')
    setNotice('')
    try { await work() } catch(reason) { setError(message(reason)) } finally { setBusy(false) }
  }

  async function refreshPlan() {
    const next = await apiClient.get<PlanDetail>(path)
    receive(next)
    onChanged({creator_user_id:next.creator_user_id,created_at:next.created_at,id:next.id,title:next.title,project_id:next.project_id,draft_version:next.draft_version,
      brief_revision:next.brief_revision,head_revision:next.head_revision,updated_at:next.updated_at})
    return next
  }

  async function saveDraft() {
    if (!dirty||!plan||!draft) return plan?.draft_version
    const result = await apiClient.patch<{draftVersion:number}>(`${path}/draft`,{
      expectedDraftVersion:plan.draft_version,title,brief:draft.brief,tasks:draft.tasks,
    })
    await refreshPlan()
    return result.draftVersion
  }

  function command(resource:'brief'|'revisions',feedback:string) {
    void perform(async()=>{
      const expectedDraftVersion = await saveDraft()
      await apiClient.post(`${path}/${resource}`,{expectedDraftVersion})
      await refreshPlan()
      if(resource==='revisions')setRevisions((await apiClient.get<{revisions:PlanRevision[]}>(`${path}/revisions`)).revisions)
      setNotice(feedback)
    })
  }

  function updateTask(id:string,patch:Partial<ProductionTask>) {
    setDraft(current=>current&&({...current,tasks:current.tasks.map(task=>task.id===id?{...task,...patch}:task)}))
  }

  function addTask(phase:Phase) {
    const id = crypto.randomUUID()
    setExpandedTasks(current=>[...current,id])
    setDraft(current=>current&&({...current,tasks:[...current.tasks,{id,phase,kind:'manual',
      title:'',instructions:'',required:true,dependsOn:[],workflowRef:null}]}))
  }

  function removeTask(id:string) {
    setDraft(current=>current&&({...current,tasks:current.tasks.filter(task=>task.id!==id)
      .map(task=>({...task,dependsOn:task.dependsOn.filter(dependency=>dependency!==id)}))}))
  }

  function move(task:ProductionTask,direction:number) {
    setDraft(current=>{
      if(!current)return current
      const phaseTasks = current.tasks.filter(item=>item.phase===task.phase)
      const target = phaseTasks[phaseTasks.findIndex(item=>item.id===task.id)+direction]
      if(!target)return current
      return {...current,tasks:current.tasks.map(item=>item.id===task.id?target:item.id===target.id?task:item)}
    })
  }

  function wouldCycle(taskId:string,dependency:string) {
    const visited = new Set<string>()
    const pending = [dependency]
    while(pending.length){
      const id = pending.pop()!
      if(id===taskId)return true
      if(visited.has(id))continue
      visited.add(id)
      pending.push(...(draft?.tasks.find(task=>task.id===id)?.dependsOn??[]))
    }
    return false
  }

  function historyTasks(tasks:ProductionTask[],revision:number) {
    return phases.filter(([phase])=>tasks.some(task=>task.phase===phase)).map(([phase,label])=><section key={phase}><h4>{label}</h4>
      <ol>{tasks.filter(task=>task.phase===phase).map(task=><li key={task.id}>
        <strong>{task.title}</strong>{task.instructions&&<p>{task.instructions}</p>}
        {task.dependsOn.length>0&&<p>依赖 {task.dependsOn.map(id=>tasks.find(item=>item.id===id)?.title??id).join('、')}</p>}
        {task.workflowRef&&<PinnedWorkflow root={projectRoute} reference={task.workflowRef}/>}
        {task.kind==='workflow'&&<ProductionTaskRuns path={`${path}/revisions/${revision}/tasks/${encodeURIComponent(task.id)}/runs`}
          taskTitle={task.title} projectId={projectId} current={revision===plan?.head_revision}/>}
        {task.kind==='workflow'&&canEdit&&<ProductionResults key={revision}
          path={`${path}/revisions/${revision}/tasks/${encodeURIComponent(task.id)}/results`}
          projectId={projectId} current={revision===plan?.head_revision}/>}
        {task.kind==='manual'&&canEdit&&<ManualCompletion path={`${path}/revisions/${revision}/tasks/${encodeURIComponent(task.id)}/completion`}
          current={revision===plan?.head_revision}/>}
      </li>)}</ol>
    </section>)
  }

  const briefReady = plan?.briefConfirmed&&JSON.stringify(draft?.brief)===JSON.stringify(plan.draft?.brief)
  const confirmable = Boolean(draft&&(draft.brief.intentText.trim()||Object.values(draft.brief.fields).some(value=>value.trim())))
  return <div className="production-editor" aria-busy={busy}>
    {confirmation&&<DangerConfirmation action={confirmation} onClose={()=>setConfirmation(null)}/>}
    {error&&<div className="production-feedback"><p className="server-error" role="alert">{error}</p>
      <Button className="ui-button" disabled={busy} onClick={()=>confirmChanges(dirty,'重新读取将放弃当前未保存的修改。','重新读取',()=>{setError('');setReload(reload+1)})}>重新读取</Button></div>}
    {!plan&&!error&&<p role="status">正在读取计划详情…</p>}
    {plan&&<>
      <div className="production-toolbar">
        <div className="production-plan-title"><strong>{plan.title}</strong><span>{plan.head_revision? `正式版本 v${plan.head_revision}`:'尚未保存正式版本'}</span></div>
        <label>历史版本<select value={history?.revision??''} disabled={busy} onChange={event=>{
          const revision=event.target.value
          if(!revision){setHistory(null);return}
          void perform(async()=>setHistory(await apiClient.get<PlanRevision>(`${path}/revisions/${revision}`)))
        }}><option value="">当前草稿</option>{revisions.map(version=><option value={version.revision} key={version.revision}>v{version.revision}</option>)}</select></label>
        {canWrite&&!history&&<Button className="ui-button primary" disabled={busy||!dirty||!title.trim()} onClick={()=>void perform(async()=>{await saveDraft();setNotice('草稿已保存。')})}>保存草稿</Button>}
      </div>
      {canEdit&&<ProductionProposals jump={proposalJump} path={`${path}/proposals`} draftVersion={plan.draft_version} dirty={dirty}
        onReload={()=>confirmChanges(dirty,'重新读取将放弃未保存的编辑。','重新读取',()=>perform(async()=>{await refreshPlan()}))}/>}
      {notice&&<p className="production-notice" role="status">{notice}</p>}
       {history?<section className="production-section"><h3>版本 v{history.revision} · 只读</h3>
        {canEdit&&<RevisionLineagePanel key={history.revision} path={`${path}/revisions/${history.revision}/lineage`}
          onProposal={id=>setProposalJump({id})}/>}
        {history.snapshot&&<><h4>{history.snapshot.title}</h4><p>{history.snapshot.brief.intentText}</p>
          <dl>{Object.entries(history.snapshot.brief.fields).map(([key,value])=>value?<div key={key}><dt>{briefFields[key as keyof typeof briefFields]}</dt><dd>{value}</dd></div>:null)}</dl>
          {history.snapshot.brief.materialIds.length>0&&<p>参考素材 {history.snapshot.brief.materialIds.map(id=>materials.find(item=>item.materialId===id)?.originalFileName??id).join('、')}</p>}
          <p>需求版本 v{history.brief_revision}</p>
          {historyTasks(history.snapshot.tasks,history.revision)}
          {canEdit&&<ProductionBatches key={history.revision} path={`${path}/revisions/${history.revision}/batches`}
            projectId={projectId} tasks={history.snapshot.tasks} current={history.revision===plan.head_revision}/>}</>}
      </section>:draft?<>
        <fieldset className="production-section" disabled={!canWrite||busy}>
          <legend>创作需求</legend>
          <label>计划名称<input value={title} maxLength={160} onChange={event=>setTitle(event.target.value)}/></label>
          <label>创作意图<textarea value={draft.brief.intentText} rows={4} maxLength={8000}
            onChange={event=>setDraft({...draft,brief:{...draft.brief,intentText:event.target.value}})}/></label>
          <div className="production-fields">{Object.entries(briefFields).map(([key,label])=>
            <label key={key}>{label}<input maxLength={1000} value={draft.brief.fields[key as keyof typeof briefFields]??''}
              onChange={event=>setDraft({...draft,brief:{...draft.brief,fields:{...draft.brief.fields,[key]:event.target.value}}})}/></label>)}</div>
          <div className="production-action-row">
            <label>项目素材<select value={materialId} onChange={event=>setMaterialId(event.target.value)}>
              <option value="">选择参考素材</option>{materials.filter(item=>!draft.brief.materialIds.includes(item.materialId)).map(item=><option key={item.materialId} value={item.materialId}>{item.originalFileName}</option>)}
            </select></label>
            {materialCursor&&<Button className="ui-button" disabled={loadingMoreMaterials} onClick={()=>void loadMoreMaterials()}>{loadingMoreMaterials?'正在加载…':'加载更多素材'}</Button>}
            <Button className="ui-button" disabled={!materialId||draft.brief.materialIds.length>=30} onClick={()=>{
              setDraft({...draft,brief:{...draft.brief,materialIds:[...draft.brief.materialIds,materialId]}})
              setMaterialId('')
            }}>添加参考</Button>
            <Button className="ui-button" disabled={!title.trim()} onClick={()=>void perform(async()=>{await saveDraft();onAssets()})}>在资产中上传</Button>
          </div>
          {materialError&&<p className="server-error" role="status">{materialError}</p>}
          {draft.brief.materialIds.length>0&&<ul className="production-materials">{draft.brief.materialIds.map(id=><li key={id}>
            {materials.find(item=>item.materialId===id)?.originalFileName??id}
            <Button className="ui-button" aria-label={`移除参考 ${materials.find(item=>item.materialId===id)?.originalFileName??id}`} onClick={()=>setDraft({...draft,brief:{...draft.brief,materialIds:draft.brief.materialIds.filter(item=>item!==id)}})}>移除</Button>
          </li>)}</ul>}
          <div className="production-action-row">
            <Button className="ui-button primary" disabled={!confirmable||!title.trim()||briefReady} onClick={()=>command('brief','创作需求已确认。')}>确认需求</Button>
            {briefReady&&<span>已确认 · v{plan.brief_revision}</span>}
          </div>
        </fieldset>
        <fieldset className="production-section" disabled={!canWrite||busy}>
          <legend>制作任务</legend>
          {phases.map(([phase,label])=>{
            const tasks = draft.tasks.filter(task=>task.phase===phase)
            return <section className="production-phase" key={phase}>
              <header><h3>{label}</h3><Button className="ui-button" disabled={draft.tasks.length>=80} onClick={()=>addTask(phase)}>新增{label}任务</Button></header>
              {tasks.map((task,index)=><details key={task.id} open={expandedTasks.includes(task.id)}>
                <summary onClick={event=>{event.preventDefault();setExpandedTasks(current=>current.includes(task.id)?current.filter(id=>id!==task.id):[...current,task.id])}}>{task.title||'新任务'}</summary>
                <div className="production-fields">
                  <label>任务标题<input value={task.title} maxLength={160} onChange={event=>updateTask(task.id,{title:event.target.value})}/></label>
                  <label>任务类型<select value={task.kind} onChange={event=>updateTask(task.id,{kind:event.target.value==='workflow'?'workflow':'manual',workflowRef:null})}>
                    <option value="manual">人工任务</option><option value="workflow">Workflow</option>
                  </select></label>
                </div>
                <label>任务说明<textarea value={task.instructions} rows={2} maxLength={2400} onChange={event=>updateTask(task.id,{instructions:event.target.value})}/></label>
                <label className="production-check"><input type="checkbox" checked={task.required} onChange={event=>updateTask(task.id,{required:event.target.checked})}/>必做任务</label>
                {task.kind==='workflow'&&<div className="production-action-row">
                  <WorkflowPicker root={projectRoute} reference={task.workflowRef} candidates={candidates} onChange={workflowRef=>updateTask(task.id,{workflowRef})}/>
                  {after&&<Button className="ui-button" onClick={()=>void perform(async()=>{
                    const next=await apiClient.get<{items:Candidate[];nextAfter:string|null}>(`${projectRoute}/workflows/catalog?after=${encodeURIComponent(after)}`)
                    setCandidates([...candidates,...next.items]);setAfter(next.nextAfter)
                  })}>加载更多 Workflow</Button>}
                </div>}
                <details><summary>任务依赖{task.dependsOn.length?`（${task.dependsOn.length}）`:''}</summary>
                  {draft.tasks.filter(item=>item.id!==task.id).map(item=><label className="production-check" key={item.id}>
                    <input type="checkbox" checked={task.dependsOn.includes(item.id)} disabled={!task.dependsOn.includes(item.id)&&wouldCycle(task.id,item.id)} onChange={event=>
                      updateTask(task.id,{dependsOn:event.target.checked?[...task.dependsOn,item.id]:task.dependsOn.filter(id=>id!==item.id)})}/>
                    {item.title||'未命名任务'} · {productionPhases[item.phase]}
                  </label>)}
                </details>
                <div className="production-action-row">
                  <Button className="ui-button" disabled={index===0} onClick={()=>move(task,-1)}>上移</Button>
                  <Button className="ui-button" disabled={index===tasks.length-1} onClick={()=>move(task,1)}>下移</Button>
                  <Button className="ui-button danger" onClick={()=>{
                    confirmChanges(draft.tasks.some(item=>item.dependsOn.includes(task.id)),'删除此任务将同时移除其他任务对它的依赖。','删除任务',()=>removeTask(task.id))
                  }}>删除任务</Button>
                </div>
              </details>)}
            </section>
          })}
          <Button className="ui-button primary" disabled={!briefReady||!title.trim()||!draft.tasks.length||draft.tasks.some(task=>!task.title.trim()||task.kind==='workflow'&&!task.workflowRef)}
            onClick={()=>command('revisions','正式计划版本已保存。')}>保存正式版本</Button>
        </fieldset>
      </>:<p role="status">当前角色可查看计划与版本摘要。</p>}
    </>}
  </div>
}

function PinnedWorkflow({root,reference}:{root:ApiPath;reference:WorkflowRef}){
  const [open,setOpen]=useState(false)
  const name=useWorkflowRead<{name:string}>(open?`${root}/workflows/definitions/${encodeURIComponent(reference.definitionId)}?revision=${reference.revision}`:null)
  return <details onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>固定 Workflow v{reference.revision}</summary>
    {name.loading&&<p role="status">正在读取固定版本…</p>}
    {name.error&&<p role="status">{name.error}</p>}
    {name.data&&<p>{name.data.name}</p>}
  </details>
}

export function WorkflowPicker({root,reference,candidates,onChange}:{
  root:ApiPath;reference:WorkflowRef|null;candidates:Candidate[];onChange:(value:WorkflowRef|null)=>void
}){
  const id=reference?.definitionId??''
  const [before,setBefore]=useState<number|null>(null)
  const versions=useWorkflowRead<{items:{revision:number}[];nextBefore:number|null}>(id?
    `${root}/workflows/definitions/${encodeURIComponent(id)}/revisions${before?`?before=${before}`:''}`:null)
  const active=candidates.find(item=>item.id===id)
  const choices=[...new Set([...(reference?[reference.revision]:[]),...(active?[active.revision]:[]),...(versions.data?.items.map(item=>item.revision)??[])])]
    .sort((a,b)=>b-a)
  return <>
    <label>Workflow<Select label="Workflow" value={id||'none'} onValueChange={value=>{
      setBefore(null)
      const item=candidates.find(candidate=>candidate.id===value)
      onChange(item?{definitionId:item.id,revision:item.revision}:null)
    }} options={[{value:'none',label:'选择 Workflow'},...(id&&!active?[{value:id,label:'已关联 Workflow'}]:[]),...candidates.map(item=>({value:item.id,label:item.name}))]}/></label>
    {reference&&<label>Workflow 固定版本<Select label="Workflow 固定版本" value={String(reference.revision)} onValueChange={value=>onChange({...reference,revision:Number(value)})}
      options={choices.map(revision=>({value:String(revision),label:'v'+revision}))}/></label>}
    {versions.data?.nextBefore&&<Button className="ui-button" onClick={()=>setBefore(versions.data!.nextBefore)}>更早版本</Button>}
    {before&&<Button className="ui-button" onClick={()=>setBefore(null)}>返回最新版本</Button>}
    {versions.error&&<p role="status">{versions.error}</p>}
  </>
}

function ManualCompletion({path,current}:{path:ApiPath;current:boolean}){
  const completion=useWorkflowRead<{completion:{actorId:string;createdAt:string}|null}>(path)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const value=completion.data?.completion
  async function confirm(){
    setBusy(true);setError('')
    try{await apiClient.post(path,{});completion.retry()}
    catch(cause){setError(message(cause))}
    finally{setBusy(false)}
  }
  return <div className="production-action-row">
    {value&&<p role="status">已人工确认 · {new Date(value.createdAt).toLocaleString('zh-CN')}</p>}
    {current&&completion.data&&!value&&<Button className="ui-button" disabled={busy} onClick={()=>void confirm()}>确认人工任务完成</Button>}
    {(error||completion.error)&&<p role="alert">{error||completion.error}</p>}
  </div>
}

import {useState} from 'react'
import {Search} from 'lucide-react'
import {useWorkflowRead,workflowReadError} from './workflow-read'
import {Button} from '@/components/ui/button'
import type {PersistedWorkflowDefinition} from '@/infrastructure/repository/domain'
import type {RunDetail,RunSummary,RunNode} from '@/services/workflow/canvas-execution'
import {WorkflowDefinitionEditor} from './WorkflowDefinitionEditor'
import {apiClient} from '@/api/client'
import type {ExecutionCheck} from '@/services/workflow/canvas-execution'
import './workflow-management.css'

type WorkflowSelection={q:string;status:string;id:string;runId:string}
export type DefinitionView=({kind:'detail'}&PersistedWorkflowDefinition)|{kind:'summary';id:string;projectId:string;revision:number;name:string;createdAt:string}
type CatalogItem={id:string;name:string;revision:number;archived:boolean;updatedAt:string|null;creator:string|null;recentRunId:string|null;
  recentRunStatus:string|null;recentRunAt:string|null;recentRunRevision:number|null}
type RevisionItem={revision:number;savedAt:string|null}
type Outputs={items:{nodeRunId:string;slots:{outputId:string;dataType:string;simulation:boolean}[]}[];nextCursor:string|null}

export const workflowStatusLabels:Record<string,string>={
  pending:'等待',running:'运行中',paused:'已暂停',awaiting_review:'等待审核',needs_revision:'待修订',
  succeeded:'成功',failed:'失败',cancelled:'已取消',never:'尚未运行',
}
const errors:Record<string,string>={dispatch_limit:'项目派发额度已用完',provider_rejected:'模型服务拒绝了请求',
  outcome_unknown:'派发结果未知',blocked_by_recovery:'等待运行恢复',dependency_failed:'上游节点未完成',
  input_validation:'输入无效',output_validation:'结果无效',cancelled:'节点已取消',authorization:'项目权限已失效',
  executor_unavailable:'执行能力不可用',graph_contract:'执行版本不匹配',transient:'服务暂时不可用',definitive:'节点执行失败',retryable:'节点遇到暂时性错误'}
const statusText=(value:string|null)=>value?workflowStatusLabels[value]??value:workflowStatusLabels.never
const dateText=(value:string|null)=>value?new Date(value).toLocaleString():'—'
function ReadStatus({loading,error,retry}:{loading:boolean;error:string;retry:()=>void}){
  return error?<div role="alert" className="server-error">{error} <Button size="sm" variant="outline" onClick={retry}>重试读取</Button></div>:
    loading?<p role="status" className="server-note">正在读取…</p>:null
}
export function WorkflowManagement({project,canEdit,onCanvas,onRun}:{
  project:{id:string};canEdit:boolean;onCanvas:(id:string)=>void;onRun:()=>Promise<void>
}){
  const [selection,onSelection]=useState<WorkflowSelection>({q:'',status:'',id:'',runId:''})
  const [archived,setArchived]=useState(false)
  const [mode,setMode]=useState<'create'|'edit'|'rename'|'copy'|'archive'|null>(null)
  const [preview,setPreview]=useState<number|null>(null)
  const [name,setName]=useState('')
  const [busy,setBusy]=useState(false)
  const [notice,setNotice]=useState('')
  const [error,setError]=useState('')
  const [checked,setChecked]=useState<{id:string;check:ExecutionCheck}|null>(null)
  const root=`/api/v1/projects/${encodeURIComponent(project.id)}/workflows` as const
  const [after,setAfter]=useState<string|null>(null)
  const [before,setBefore]=useState<number|null>(null)
  const [cursor,setCursor]=useState<string|null>(null)
  const query=new URLSearchParams({q:selection.q,...(selection.status?{status:selection.status}:{}),...(after?{after}:{}),...(archived?{archived:'true'}:{})})
  const catalog=useWorkflowRead<{items:CatalogItem[];nextAfter:string|null}>(`${root}/catalog?${query}`)
  const definitionPath=selection.id?`${root}/definitions/${encodeURIComponent(selection.id)}` as const:null
  const definition=useWorkflowRead<DefinitionView>(definitionPath)
  const versions=useWorkflowRead<{items:RevisionItem[];nextBefore:number|null}>(definitionPath?`${definitionPath}/revisions${before?`?before=${before}`:''}`:null)
  const runs=useWorkflowRead<{items:RunSummary[];nextCursor:string|null}>(selection.id?
    `${root}/executions?definitionId=${encodeURIComponent(selection.id)}${cursor?`&cursor=${encodeURIComponent(cursor)}`:''}`:null)
  const filter=(values:Partial<WorkflowSelection>)=>{setAfter(null);onSelection({...selection,...values})}
  const choose=(item:CatalogItem)=>{
    setBefore(null);setCursor(null);setPreview(null);setMode(null);setChecked(null);setError('');setNotice('')
    onSelection({...selection,id:item.id,runId:''})
  }
  const info=definition.data
  const editable=canEdit&&!archived&&info?.kind==='detail'
  const locations=useWorkflowRead<{items:{id:string;name:string;exact:boolean}[]}>(definitionPath&&info?
    `${definitionPath}/canvas-locations?revision=${info.revision}`:null)
  const historical=useWorkflowRead<DefinitionView>(definitionPath&&preview?`${definitionPath}?revision=${preview}`:null)
  const v2=info?.kind==='detail'&&'schemaVersion' in info&&info.schemaVersion===2?info:undefined
  const canvasGraph=Boolean(v2?.nodes.some(node=>node.type==='output.canvas@1'||node.registryVersion==='forge-workflow-d2-tokenbox-reference-v1'))
  const canEditGraph=editable&&v2&&!canvasGraph&&locations.data?.items.length===0
  function finish(value:PersistedWorkflowDefinition, message:string){
    setMode(null);setArchived(false);setPreview(null);setBefore(null);setCursor(null);setAfter(null);setChecked(null)
    onSelection({q:'',status:'',id:value.id,runId:''})
    setNotice(message)
    catalog.retry();definition.retry();versions.retry();locations.retry()
  }
  async function update(){
    if(!editable||!info||!definitionPath||busy||!mode)return
    setError('');setBusy(true)
    try{
      const expectedRevision=info.revision
      if(mode==='rename'){
        const saved=await apiClient.patch<PersistedWorkflowDefinition>(definitionPath,{expectedRevision,name:name.trim()})
        finish(saved,'名称已保存。已有 Canvas 仍使用原绑定版本。')
      }else if(mode==='copy'){
        const saved=await apiClient.post<PersistedWorkflowDefinition>(`${definitionPath}/copy`,{expectedRevision,name:name.trim()})
        finish(saved,'副本已创建。')
      }else if(mode==='archive'){
        await apiClient.post(`${definitionPath}/archive`,{expectedRevision})
        setMode(null);setArchived(true);setAfter(null);setChecked(null)
        onSelection({q:'',status:'',id:info.id,runId:''})
        setNotice('已归档。版本与运行历史已保留。')
        catalog.retry()
      }
    }catch(cause){setError(workflowReadError(cause))}
    finally{setBusy(false)}
  }
  async function run(start:boolean){
    if(!editable||!info||busy||canvasGraph||locations.data?.items.length!==0)return
    const command={definitionId:info.id,definitionRevision:info.revision,scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[]}
    setError('');setBusy(true)
    try{
      if(start){
        const accepted=await apiClient.post<{executionId:string}>(`${root}/executions`,command)
        setChecked(null)
        onSelection({...selection,runId:accepted.executionId});runs.retry();catalog.retry()
        setNotice('已提交运行。')
        void onRun().catch(()=>{})
      }else setChecked({id:info.id,check:await apiClient.post<ExecutionCheck>(`${root}/executions/preflight`,command)})
    }catch(cause){setError(workflowReadError(cause))}
    finally{setBusy(false)}
  }
  const runCheck=checked?.id===info?.id&&checked?.check.definitionRevision===info?.revision?checked?.check:null
  return <div className="workflow-management" aria-label="Workflow 管理中心">
    <header className="d02-heading"><h2>Workflow 管理</h2>
      {canEdit&&!archived&&<Button disabled={busy||mode==='create'||mode==='edit'} onClick={()=>{setMode('create');setError('');setNotice('')}}>新建 Workflow</Button>}</header>
    {notice&&<p role="status">{notice}</p>}
    {error&&<p role="alert" className="server-error">{error}</p>}
    <div className="d02-columns">
      <section className="server-card d02-list" aria-label="已保存 Workflow">
        <div className="d02-filters">
          <label><input type="checkbox" checked={archived} disabled={busy||mode==='edit'||mode==='create'} onChange={event=>{
            setArchived(event.target.checked);setMode(null);setAfter(null);setError('');setNotice('');onSelection({q:'',status:'',id:'',runId:''})
          }}/> 已归档</label>
          <label className="d02-search"><Search size={16} aria-hidden="true"/><input aria-label="搜索 Workflow 名称" placeholder="搜索名称" maxLength={160} value={selection.q} onChange={event=>filter({q:event.target.value})}/></label>
          <label><select aria-label="按最近运行状态筛选" value={selection.status} onChange={event=>filter({status:event.target.value})}><option value="">所有状态</option>{Object.entries(workflowStatusLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
        </div>
        <ReadStatus {...catalog}/>
        {catalog.data?.items.length===0&&<p role="status" className="server-note">{selection.q||selection.status?'没有匹配的 Workflow。':archived?'没有已归档的 Workflow。':'当前项目尚未保存 Workflow。'}</p>}
        {!!catalog.data?.items.length&&<ul className="d02-index">{catalog.data.items.map(item=><li key={item.id}>
          <button type="button" aria-pressed={selection.id===item.id} disabled={busy||mode==='edit'||mode==='create'} onClick={()=>choose(item)}>
            <span className="d02-index-title"><strong>{item.name}</strong><span className={`run-status run-${item.recentRunStatus??'never'}`}>{statusText(item.recentRunStatus)}</span></span>
            <span className="d02-meta">v{item.revision} · 更新 {dateText(item.updatedAt)}</span>

          </button>
        </li>)}</ul>}
        {(after||catalog.data?.nextAfter)&&<div className="d02-actions">{after&&<Button size="sm" variant="outline" onClick={()=>setAfter(null)}>回到首页</Button>}
          {catalog.data?.nextAfter&&<Button size="sm" variant="outline" onClick={()=>setAfter(catalog.data!.nextAfter)}>下一页</Button>}</div>}
      </section>
      <div className="d02-detail">
        {mode==='create'&&<section className="server-card"><WorkflowDefinitionEditor root={root} onSaved={value=>finish(value,'Workflow 已创建。')} onCancel={()=>setMode(null)}/></section>}
        {!selection.id&&mode!=='create'&&<p className="server-note">选择一个 Workflow 后查看版本与运行记录。</p>}
        {selection.id&&<ReadStatus {...definition}/>}
        {info&&mode!=='create'&&<section className="server-card" aria-label="Workflow 详情">
          <header className="d02-heading"><div><h3>{info.name}</h3><p className="muted">最新 Revision v{info.revision}{info.kind==='detail'&&` · ${info.nodes.length} 个节点`}</p></div>
          </header>
          {editable&&<div className="d02-actions">
            {canEditGraph&&<Button size="sm" disabled={busy||Boolean(mode)} onClick={()=>setMode('edit')}>编辑 Definition</Button>}
            <Button variant="outline" size="sm" disabled={busy||Boolean(mode)} onClick={()=>{setName(info.name);setMode('rename')}}>改名</Button>
            <Button variant="outline" size="sm" disabled={busy||Boolean(mode)} onClick={()=>{setName(`${info.name} 副本`.slice(0,160));setMode('copy')}}>复制</Button>
            <Button variant="outline" size="sm" disabled={busy||Boolean(mode)} onClick={()=>setMode('archive')}>归档</Button>
            {!canvasGraph&&locations.data?.items.length===0&&<Button variant="outline" size="sm" disabled={busy||Boolean(mode)} onClick={()=>void run(false)}>检查运行条件</Button>}
          </div>}
          {mode==='edit'&&v2&&<WorkflowDefinitionEditor key={v2.id} root={root} definition={v2}
            onSaved={value=>finish(value,'Definition 已保存。')} onCancel={()=>{setMode(null);definition.retry();versions.retry();locations.retry()}}/>}
          {(mode==='rename'||mode==='copy'||mode==='archive')&&<form className="d02-section d02-actions" onSubmit={event=>{event.preventDefault();void update()}}>
            {mode==='archive'?<p>归档后无法启动新 Run，既有版本与运行记录仍可查看。</p>:
              <label>{mode==='copy'?'副本名称':'新名称'}<input value={name} maxLength={160} disabled={busy} onChange={event=>setName(event.target.value)}/></label>}
            <Button type="submit" disabled={busy||(mode!=='archive'&&!name.trim())||(mode==='rename'&&name.trim()===info.name)}>
              {mode==='archive'?'确认归档':mode==='copy'?'创建副本':'保存名称'}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={()=>setMode(null)}>取消</Button>
          </form>}
          {runCheck&&!mode&&<div className="d02-section">
            <p>将运行 Revision v{runCheck.definitionRevision}，包含 {runCheck.selectedNodeIds.length} 个节点，最多派发 {runCheck.dispatch?.maximum??0} 次模型调用。</p>
            {runCheck.dispatch?.mayPartiallyComplete&&<p role="status">项目剩余派发额度可能不足以完成全部节点。</p>}
            <Button size="sm" disabled={busy} onClick={()=>void run(true)}>确认运行</Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={()=>setChecked(null)}>取消运行</Button>
          </div>}
          {info.kind==='detail'&&<section className="d02-section" aria-label="关联 Canvas">
            <h4>关联 Canvas</h4>
            <ReadStatus {...locations}/>
            {locations.data?.items.length===0&&<p className="muted">无关联 Canvas</p>}
            <ul className="d02-rows">{locations.data?.items.map(location=><li key={location.id}>
              <span>{location.name} · {location.exact?'绑定最新版本':'绑定其他版本'}</span>
              <Button variant="outline" size="sm" disabled={Boolean(mode)||busy} onClick={()=>onCanvas(location.id)}>打开 Canvas</Button>
            </li>)}</ul>
          </section>}
          <section className="d02-section" aria-label="Revision 历史">
            <h4>版本历史</h4><ReadStatus {...versions}/>
            {versions.data?.items.length===0&&<p className="muted">没有可读取的版本。</p>}
            <ul className="d02-rows">{versions.data?.items.map(item=><li key={item.revision}>
              <div><strong>v{item.revision}</strong><span className="d02-meta">{item.revision===info.revision?'最新版本':'历史版本'} · {dateText(item.savedAt)}</span></div>
              <div className="d02-actions">
                <Button variant="outline" size="sm" aria-pressed={preview===item.revision} aria-label={`只读查看 v${item.revision}`} onClick={()=>setPreview(preview===item.revision?null:item.revision)}>只读查看</Button>
              </div>
            </li>)}</ul>
            {versions.data?.nextBefore&&<Button variant="outline" size="sm" onClick={()=>setBefore(versions.data!.nextBefore)}>更早版本</Button>}
            {before&&<Button variant="ghost" size="sm" onClick={()=>setBefore(null)}>返回最新版本列表</Button>}
          </section>
          {preview&&<section className="d02-section" aria-label="历史版本详情">
            <h4>Revision v{preview}</h4><ReadStatus {...historical}/>
            {historical.data?.kind==='detail'&&<><p>{historical.data.name}</p>
              <ul className="d02-rows">{historical.data.nodes.map(node=><li key={node.id}>{node.type}</li>)}</ul></>}
          </section>}
          <section className="d02-section" aria-label="Run 历史">
            <div className="d02-heading"><h4>运行历史</h4><Button variant="ghost" size="sm" onClick={runs.retry}>刷新运行记录</Button></div><ReadStatus {...runs}/>
            {runs.data?.items.length===0&&<p className="muted">此 Workflow 尚无运行记录。</p>}
            <ul className="d02-rows">{runs.data?.items.map(run=><li key={run.id}>
              <div><strong>{statusText(run.status)} · v{run.definitionRevision}</strong><span className="d02-meta">{dateText(run.createdAt)}</span><span className="d02-meta d02-id">{run.id}</span></div>
              <Button variant="outline" size="sm" aria-pressed={selection.runId===run.id} onClick={()=>onSelection({...selection,runId:run.id})}>查看 Run</Button>
            </li>)}</ul>
            {selection.runId&&<Button variant="ghost" size="sm" onClick={()=>onSelection({...selection,runId:''})}>查看最近运行</Button>}
            {runs.data?.nextCursor&&<Button variant="outline" size="sm" onClick={()=>setCursor(runs.data!.nextCursor)}>更早运行</Button>}
            {cursor&&<Button variant="ghost" size="sm" onClick={()=>setCursor(null)}>返回最近运行</Button>}
          </section>
          <ManagedRun key={selection.runId||runs.data?.items[0]?.id} root={root} workflowId={info.id}
            id={selection.runId||runs.data?.items[0]?.id||''} recent={!selection.runId} canReadContent={info.kind==='detail'} onCanvas={onCanvas}/>
        </section>}
      </div>
    </div>
  </div>
}

function ManagedRun({root,workflowId,id,recent,canReadContent,onCanvas}:{
  root:`/api/v1/${string}`;workflowId:string;id:string;recent:boolean;canReadContent:boolean;onCanvas:(id:string)=>void
}){
  const path=id?`${root}/executions/${encodeURIComponent(id)}` as const:null
  const run=useWorkflowRead<RunDetail>(path)
  const valid=run.data?.execution.workflowId===workflowId
  const [cursor,setCursor]=useState<string|null>(null)
  const outputs=useWorkflowRead<Outputs>(path&&valid?`${path}/outputs${cursor?`?cursor=${encodeURIComponent(cursor)}`:''}`:null)
  const [selectedOutput,setSelectedOutput]=useState('')
  const preview=useWorkflowRead<{content?:string;mediaType?:string;value?:unknown}>(path&&valid&&canReadContent&&selectedOutput?
    `${path}/outputs/${encodeURIComponent(selectedOutput)}/content?preview=true`:null)
  if(!id)return null
  const execution=run.data?.execution
  const canvasId=run.data?.definition?.nodes.find(node=>node.type==='output.canvas@1')?.parameters?.canvasId
  const nodes=run.data?.nodes??[]
  const savedOutputs=outputs.data?.items.flatMap(item=>item.slots)??[]
  const name=(node:RunNode)=>run.data?.definition?.nodes.find(item=>item.id===node.nodeId)?.type??'节点'
  return <section className="d02-section" aria-label="Run 只读详情">
    <div className="d02-heading"><h4>{recent?'最近运行结果':'Run 只读详情'}</h4><Button variant="ghost" size="sm" onClick={()=>{run.retry();outputs.retry()}}>刷新 Run 详情</Button></div><ReadStatus {...run}/>
    {run.data&&!valid&&<p role="alert">该 Run 不属于当前 Workflow。</p>}
    {execution&&valid&&<>
      <div className="d02-heading"><p>{statusText(execution.status)} · v{execution.definitionRevision} · {dateText(execution.createdAt)}</p>
        {typeof canvasId==='string'&&<Button size="sm" variant="outline" onClick={()=>onCanvas(canvasId)}>打开来源 Canvas</Button>}</div>
      <p className="d02-id">Run {execution.id}</p>
      <p className="muted">{nodes.filter(node=>node.status==='succeeded').length} / {execution.nodeCount} 个节点成功</p>
      {nodes.length>0&&<ul className="d02-rows d02-run-nodes">{nodes.map(node=><li key={node.id}>
        <div><strong>{name(node)}</strong><span className="d02-meta d02-id">{node.nodeId}</span>
          {node.error&&<span className="d02-meta">{errors[node.error]??'节点执行失败，详情受限。'}</span>}</div><span>{statusText(node.status)}</span></li>)}</ul>}
      <h5>已提交 Output</h5><ReadStatus {...outputs}/>
      {outputs.data&&savedOutputs.length===0&&<p className="muted">本页没有已提交输出。</p>}
      <ul className="d02-rows">{savedOutputs.map(item=><li key={item.outputId}><div><strong>{item.dataType}</strong>{item.simulation&&<span className="d02-meta">模拟输出</span>}<code className="d02-meta d02-id">{item.outputId}</code></div>
        {canReadContent&&<Button size="sm" variant="outline" onClick={()=>setSelectedOutput(item.outputId)}>预览输出</Button>}</li>)}</ul>
      {outputs.data?.nextCursor&&<Button size="sm" variant="outline" onClick={()=>setCursor(outputs.data!.nextCursor)}>更多输出</Button>}
      {selectedOutput&&<ReadStatus {...preview}/>}
      {preview.data?.content&&preview.data.mediaType==='image/webp'&&<img className="d02-output-preview" alt="已提交 Workflow 输出" src={`data:image/webp;base64,${preview.data.content}`}/>}
      {preview.data?.value!==undefined&&<pre className="d02-id">{typeof preview.data.value==='string'?preview.data.value:JSON.stringify(preview.data.value,null,2)}</pre>}
    </>}
  </section>
}

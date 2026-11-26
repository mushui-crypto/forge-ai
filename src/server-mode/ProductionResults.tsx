import {Textarea} from '@/components/ui/text-field'
import {Disclosure} from '@/components/ui/disclosure'
import {EmptyState} from '@/components/ui/empty-state'
import {useState} from 'react'
import {apiClient} from '@/api/client'
import {Button} from '@/components/ui/button'
import {useWorkflowRead} from './workflow-read'
import {runError,type ProductionApiPath} from './ProductionFixtureDialog'
import {traceLocation} from './AgentTraceViewer'
import {RunDetail} from './ProductionTaskRuns'

type Role='primary'|'alternative'
type Choice={outputId:string;role:Role}
type Candidate={outputId:string;executionId:string|null;taskRunId:string;definitionRevision:number;batchId:string|null;mediaType:string|null;
  dataType:string;createdAt:string;preview?:{text?:string;image?:string}}
type Page={items:Candidate[];nextAfter:string|null}
type Revision={revision:number;previousRevision:number|null;actorId:string;createdAt:string;operation:'select'|'replace'|'clear'|'reject';reason:string;choices:(Choice&{executionId:string})[]}
type History={effectiveChoices?:Choice[];current?:Revision|null;versions:Revision[];nextBefore:number|null}
const roleLabel={primary:'主方案',alternative:'备选'}
const operations={select:'首次选择',replace:'更新选择',clear:'清空选择',reject:'拒绝候选'}

export function ProductionResults({path,projectId,current}:{path:ProductionApiPath;projectId:string;current:boolean}){
  return <Disclosure title="成果管理">
    <Results path={path} projectId={projectId} current={current}/>
  </Disclosure>
}

function Results({path,projectId,current}:{path:ProductionApiPath;projectId:string;current:boolean}){
  const [after,setAfter]=useState<string|null>(null)
  const [before,setBefore]=useState<number|null>(null)
  const candidates=useWorkflowRead<Page>(after?`${path}?after=${encodeURIComponent(after)}`:path)
  const history=useWorkflowRead<History>(`${path}/selection`)
  const older=useWorkflowRead<History>(before?`${path}/selection?before=${before}`:null)
  const [draft,setDraft]=useState<{choices:Choice[];revision:number}|null>(null)
  const [reason,setReason]=useState('')
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const [busy,setBusy]=useState(false)
  const [run,setRun]=useState<Candidate|null>(null)
  const selected=draft?.choices??history.data?.effectiveChoices??history.data?.current?.choices??[]
  const versions=before?older.data:history.data
  const title=(id:string)=>candidates.data?.items.find(item=>item.outputId===id)?.preview?.text??id
  function setRole(id:string,role:Role|null){
    const previous=selected.filter(item=>item.outputId!==id)
    const choices=role==='primary'?previous.map(item=>item.role==='primary'?{...item,role:'alternative' as const}:item):previous
    if(role)choices.push({outputId:id,role})
    setDraft({revision:draft?.revision??history.data?.current?.revision??0,choices})
    setNotice('')
  }
  async function save(){
    if(!draft||busy||!current)return
    setBusy(true);setError('');setNotice('')
    try{
      await apiClient.post(`${path}/selection`,{expectedRevision:draft.revision,choices:draft.choices.map(({outputId,role})=>({outputId,role})),reason})
      setDraft(null);setReason('');setBefore(null);history.retry()
      setNotice('成果选择已保存。')
    }catch(cause){setError(runError(cause))}
    finally{setBusy(false)}
  }
  function reload(){
    setDraft(null);setReason('');setError('');setNotice('');history.retry();candidates.retry()
  }
  return <section className="production-section production-results" aria-label="任务成果管理">
    <h4>候选成果</h4>
    {notice&&<p role="status">{notice}</p>}
    {(error||candidates.error||history.error||older.error)&&<p className="server-error" role="alert">{error||candidates.error||history.error||older.error}</p>}
    {candidates.loading&&<p role="status">正在读取成果…</p>}
    {candidates.data?.items.length===0&&<EmptyState compact title="暂无已确认成果"/>}
    <ul className="production-candidates">{candidates.data?.items.map(item=>{
      const choice=selected.find(entry=>entry.outputId===item.outputId)
      return <li key={item.outputId}>
        {item.preview?.image&&<img alt="候选成果缩略图" src={`data:image/webp;base64,${item.preview.image}`}/>}
        {item.preview?.text!==undefined&&<p>{item.preview.text}</p>}
        <p>{item.mediaType??item.dataType} · {item.batchId?'批次':'单任务'} · {item.executionId?`Workflow v${item.definitionRevision}`:'Agent'} · {new Date(item.createdAt).toLocaleString('zh-CN')}</p>
        <div className="production-action-row">
          {choice&&<strong>{roleLabel[choice.role]}</strong>}
          {current&&history.data&&<><Button className="ui-button" disabled={busy||choice?.role==='primary'} onClick={()=>setRole(item.outputId,'primary')}>设为主方案</Button>
            <Button className="ui-button" disabled={busy||choice?.role==='alternative'} onClick={()=>setRole(item.outputId,'alternative')}>加入备选</Button>
            {choice&&<Button className="ui-button" disabled={busy} onClick={()=>setRole(item.outputId,null)}>移除选择</Button>}</>}
          {current&&history.data&&!choice&&<Button disabled={busy||!!draft} onClick={async()=>{
            setBusy(true);setError('')
            try{await apiClient.post(`${path}/review`,{expectedRevision:history.data?.current?.revision??0,decision:'reject',outputId:item.outputId,reason});history.retry();setNotice('已拒绝候选。')}
            catch(cause){setError(runError(cause))}finally{setBusy(false)}
          }}>拒绝候选</Button>}
          <Button className="ui-button" aria-expanded={run?.outputId===item.outputId} onClick={()=>setRun(run?.outputId===item.outputId?null:item)}>查看来源</Button>
        </div>
        {run?.outputId===item.outputId&&!item.executionId&&<a href={traceLocation(projectId,{kind:'runs',id:item.taskRunId})}>查看 Agent 执行记录</a>}
        {run?.outputId===item.outputId&&item.executionId&&<div>
          <p>Workflow Run <code>{item.executionId}</code></p>
          {item.batchId&&<p>批次 <code>{item.batchId}</code></p>}
          <RunDetail path={`/api/v1/projects/${encodeURIComponent(projectId)}/workflows/executions/${encodeURIComponent(item.executionId)}`}
            run={{executionId:item.executionId,taskRunId:item.taskRunId,definitionRevision:item.definitionRevision,
              jobState:'completed',status:'succeeded',unresolved:false,createdAt:item.createdAt}} refresh={()=>candidates.retry()} canReadOutput readOnly/>
        </div>}
      </li>
    })}</ul>
    <div className="production-action-row">
      {after&&<Button className="ui-button" onClick={()=>setAfter(null)}>返回最新成果</Button>}
      {candidates.data?.nextAfter&&<Button className="ui-button" onClick={()=>setAfter(candidates.data!.nextAfter)}>更早成果</Button>}
      <Button className="ui-button" disabled={busy} onClick={()=>candidates.retry()}>刷新成果</Button>
    </div>
    <h4>当前选择</h4>
    {selected.length===0&&<EmptyState compact title="尚未选用成果"/>}
    {!!selected.length&&<ul>{selected.map(choice=><li key={choice.outputId}>
      {roleLabel[choice.role]} · {title(choice.outputId)}
      {current&&<Button className="ui-button" disabled={busy} onClick={()=>setRole(choice.outputId,null)}>移除</Button>}
    </li>)}</ul>}
    {current&&history.data&&<div className="production-action-row">
      <label>选择备注<Textarea rows={2} maxLength={1000} value={reason} disabled={busy} onChange={event=>setReason(event.target.value)}/></label>
      <Button className="ui-button primary" disabled={!draft||busy} onClick={()=>void save()}>保存成果选择</Button>
      <Button className="ui-button" disabled={busy} onClick={reload}>重新读取选择</Button>
    </div>}
    <Disclosure title="选择历史">
      {versions?.versions.length===0&&<EmptyState compact title="暂无选择记录"/>}
      <ol>{versions?.versions.map(version=><li key={version.revision}>
        <strong>选择 v{version.revision} · {operations[version.operation]}</strong>
        <p>{new Date(version.createdAt).toLocaleString('zh-CN')} · {version.actorId}</p>
        {version.previousRevision&&<p>前一版本 v{version.previousRevision}</p>}
        {version.reason&&<p>{version.reason}</p>}
        {!!version.choices.length&&<ul>{version.choices.map(choice=><li key={choice.outputId}>{roleLabel[choice.role]} · {title(choice.outputId)}</li>)}</ul>}
      </li>)}</ol>
      {before&&<Button className="ui-button" onClick={()=>setBefore(null)}>返回最新选择</Button>}
      {versions?.nextBefore&&<Button className="ui-button" onClick={()=>setBefore(versions.nextBefore)}>更早选择</Button>}
    </Disclosure>
  </section>
}

import {useEffect,useState} from 'react'
import {apiClient} from '@/api/client'
import {Button} from '@/components/ui/button'
import type {RevisionLineage} from '@/production/lineage'

const labels={
  retained:'与采纳时一致',changed:'采纳后内容有变化',removed:'最终版本未包含',
  'removal-retained':'保留建议中的移除',superseded:'已有后续建议',
}

export function RevisionLineagePanel({path,onProposal}:{path:`/api/v1/${string}`;onProposal:(id:string)=>void}){
  const [data,setData]=useState<{lineage:RevisionLineage|null}|null>(null)
  const [error,setError]=useState('')
  const [attempt,setAttempt]=useState(0)
  useEffect(()=>{
    const abort=new AbortController()
    apiClient.get<{lineage:RevisionLineage|null}>(path,abort.signal)
      .then(result=>{if(!abort.signal.aborted)setData(result)})
      .catch(reason=>{if(!abort.signal.aborted)setError(reason instanceof Error?reason.message:'无法读取版本来源。')})
    return ()=>abort.abort()
  },[path,attempt])
  const lineage=data?.lineage
  return <section className="production-section production-lineage" aria-label="版本来源">
    <h4>版本来源</h4>
    {error&&<p role="alert">{error} <Button type="button" variant="outline" onClick={()=>{setError('');setAttempt(attempt+1)}}>重试</Button></p>}
    {!data&&!error&&<p role="status">正在读取版本来源…</p>}
    {data&&!lineage&&<p>此历史版本没有记录完整来源。</p>}
    {lineage&&<>
      <p>草稿 v{lineage.draftVersion} · {new Date(lineage.publishedAt).toLocaleString()}</p>
      <p>发布人：{lineage.publishedBy}</p>
      {!lineage.proposals.length&&!lineage.legacyProposalIds.length&&<p>没有可关联的已采纳建议。</p>}
      {lineage.proposals.map(item=><details key={item.decisionId}>
        <summary>建议 {item.proposalId.slice(0,8)} · 采纳于草稿 v{item.draftVersion}</summary>
        <p>基准计划 v{item.baseRevision} · 需求 v{item.briefRevision}</p>
        <ul>{item.tasks.map(task=><li key={task.taskId}>{task.title} · {labels[task.state]}</li>)}</ul>
        <Button type="button" variant="outline" onClick={()=>onProposal(item.proposalId)}>查看原建议</Button>
      </details>)}
      {!!lineage.legacyProposalIds.length&&<details>
        <summary>{lineage.legacyProposalIds.length} 项旧建议的任务来源不完整</summary>
        {lineage.legacyProposalIds.map(id=><Button key={id} type="button" variant="outline" onClick={()=>onProposal(id)}>
          查看建议 {id.slice(0,8)}
        </Button>)}
      </details>}
      {!!lineage.unlinkedTaskIds.length&&<p>{lineage.unlinkedTaskIds.length} 项最终任务没有可验证的建议关联。</p>}
    </>}
  </section>
}

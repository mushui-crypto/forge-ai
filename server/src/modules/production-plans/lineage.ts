import {createHash} from 'node:crypto'
import type {DbExecutor} from '../../persistence/postgres.ts'
import type {ProductionTask} from '../../../../src/production/domain.ts'
import type {AppliedProposalSource,RevisionLineage,TaskContribution} from '../../../../src/production/lineage.ts'

export function canonicalPlanJson(value: unknown): string {
  return JSON.stringify(value, (_key,item:unknown) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([left],[right])=>left < right ? -1 : left > right ? 1 : 0))
    : item)
}

export const fingerprint=(value:unknown)=>createHash('sha256').update(canonicalPlanJson(value)).digest('hex')

export async function appliedProposalSources(db:DbExecutor,projectId:string,planId:string,draftVersion:number){
  const {rows}=await db.query<{source:AppliedProposalSource}>(`
    SELECT r.result_snapshot->'lineage' AS source FROM command_receipts r
    JOIN production_plan_proposals p ON p.project_id=r.project_id AND p.plan_id=$2
      AND p.id=r.result_snapshot->>'id' AND p.decision='applied'
    WHERE r.project_id=$1 AND r.service='ProductionProposalDecision' AND r.operation_name='decision'
      AND r.result_snapshot->'lineage' @> jsonb_build_object('schemaVersion',1,'planId',$2::text)
      AND (r.result_snapshot->'lineage'->>'draftVersion')::int<=$3
    ORDER BY (r.result_snapshot->'lineage'->>'draftVersion')::int,r.id`,[projectId,planId,draftVersion])
  const sources=rows.map(row=>row.source)
  const known=new Set(sources.map(source=>source.proposalId))
  const applied=await db.query<{id:string}>(`SELECT id FROM production_plan_proposals
    WHERE project_id=$1 AND plan_id=$2 AND decision='applied' ORDER BY decided_at,id`,[projectId,planId])
  return {sources,legacyProposalIds:applied.rows.map(row=>row.id).filter(id=>!known.has(id))}
}

export function freezeRevisionLineage({
  sources,legacyProposalIds,tasks,draftVersion,publishedBy,publishedAt,
}:{
  sources:AppliedProposalSource[];legacyProposalIds:string[];tasks:ProductionTask[];
  draftVersion:number;publishedBy:string;publishedAt:string
}):RevisionLineage {
  const current=new Map(tasks.map(task=>[task.id,task]))
  const latest=new Map<string,string>()
  for(const source of sources)for(const item of source.changes)latest.set(item.taskId,source.decisionId)
  const proposals=sources.map(({proposalId,baseRevision,briefRevision,decisionId,actorId,decidedAt,draftVersion,changes})=>({
    proposalId,baseRevision,briefRevision,decisionId,actorId,decidedAt,draftVersion,
    tasks:changes.map(({taskId,before,after}):TaskContribution=>{
      const final=current.get(taskId)
      const state=latest.get(taskId)!==decisionId?'superseded':!final?(after?'removed':'removal-retained'):
        after&&canonicalPlanJson(after)===canonicalPlanJson(final)?'retained':'changed'
      return {taskId,title:final?.title??after?.title??before?.title??taskId,state}
    }),
  }))
  return {schemaVersion:1,draftVersion,publishedBy,publishedAt,proposals,legacyProposalIds,
    unlinkedTaskIds:tasks.filter(task=>!latest.has(task.id)).map(task=>task.id)}
}

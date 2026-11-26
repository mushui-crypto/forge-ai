import {fingerprint} from './lineage.ts'
import {createHash,randomUUID} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import type {PoolClient} from 'pg'
import type {PostgresRepositorySet} from '../../persistence/postgres.ts'
import type {Brief,Draft,ProductionTask} from '../../../../src/production/domain.ts'
import {validateProposal} from '../agent-runtime/proposal-contract.ts'
import type {ProposalSnapshot} from './proposals.ts'
import {parseProductionTasks,ProductionPlanError,ProductionPlans} from './service.ts'

type Scope={projectId:string;planId:string;proposalId:string}
type Plan={draft:Draft;draft_version:number;head_revision:number|null;brief_revision:number|null}
type Proposal={snapshot:ProposalSnapshot;base_revision:number;brief_revision:number;decision:'applied'|'rejected'|null;decided_by:string|null;decided_at:Date|null}
const fail=(status:number,code:string,message:string):never=>{throw new ProductionPlanError(status,code,message)}
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const args=(scope:Scope)=>[scope.projectId,scope.planId,scope.proposalId]
const revision=(value:unknown):value is number=>typeof value==='number'&&Number.isInteger(value)&&value>0&&value<=2147483647

async function load(db:PoolClient,scope:Scope,lock:boolean){
  // Keep the order consistent with Draft writers and concurrent proposal decisions.
  const plan=(await db.query<Plan>(`SELECT draft,draft_version,head_revision,brief_revision FROM production_plans
    WHERE project_id=$1 AND id=$2${lock?' FOR UPDATE':''}`,args(scope).slice(0,2))).rows[0]
  const proposal=(await db.query<Proposal>(`SELECT snapshot,base_revision,brief_revision,decision,decided_by,decided_at
    FROM production_plan_proposals WHERE project_id=$1 AND plan_id=$2 AND id=$3
    AND snapshot @> '{"source":"agent","schemaVersion":1}'::jsonb${lock?' FOR UPDATE':''}`,args(scope))).rows[0]
  if(!plan||!proposal)return fail(404,'NOT_FOUND','找不到制作计划或建议。')
  return {plan,proposal}
}

async function targetDraft(db:PoolClient,scope:Scope,plan:Plan,proposal:Proposal){
  if(plan.draft.board)return fail(409,'PROPOSAL_STALE_DRAFT','此计划已绑定制作画布，请在画布中应用增量变更。')
  const snap=proposal.snapshot
  if(!revision(proposal.base_revision)||!revision(proposal.brief_revision)||snap.planId!==scope.planId||
    snap.baseRevision!==proposal.base_revision||snap.briefRevision!==proposal.brief_revision||
    snap.validation!=='valid'||!Array.isArray(snap.changes)||!Array.isArray(snap.targetTaskIds)||
    !['create','adjust'].includes(snap.operation)||!snap.changes.every(change=>change&&typeof change==='object')||
    typeof snap.requestId!=='string'||typeof snap.createdBy!=='string'||!/^[a-f0-9]{64}$/.test(snap.contextFingerprint))
    return fail(422,'PROPOSAL_INVALID','建议快照不完整。')
  const origin=await db.query(`SELECT 1 FROM command_receipts WHERE project_id=$1 AND service='ProductionProposalPreview'
    AND operation_name='proposal-committed' AND idempotency_key=$2 AND result_snapshot->>'proposalId'=$3`,
    [scope.projectId,hash([scope.projectId,snap.createdBy,snap.requestId]),scope.proposalId])
  if(!origin.rowCount)return fail(422,'PROPOSAL_INVALID','建议缺少可信生成收据。')
  if(plan.head_revision!==proposal.base_revision||plan.brief_revision!==proposal.brief_revision)
    return fail(409,'PROPOSAL_STALE_VERSION','计划或已确认需求版本已更新。')
  const base=(await db.query<{brief_revision:number;snapshot:{tasks:ProductionTask[];brief:Brief}}>(
    'SELECT brief_revision,snapshot FROM production_plan_revisions WHERE project_id=$1 AND plan_id=$2 AND revision=$3',
    [scope.projectId,scope.planId,proposal.base_revision])).rows[0]
  if(!base||base.brief_revision!==proposal.brief_revision||!isDeepStrictEqual(base.snapshot.tasks,plan.draft.tasks)||
    !isDeepStrictEqual(base.snapshot.brief,plan.draft.brief))
    return fail(409,'PROPOSAL_STALE_DRAFT','当前草稿的任务或需求与建议基准不同。')
  const checked=validateProposal({summary:snap.summary,rationale:snap.rationale,warnings:snap.warnings,assumptions:snap.assumptions,
    changes:snap.changes.map(change=>({action:change.action,targetTaskId:change.action==='add'?null:change.taskId,
      proposedTask:change.after,reason:change.reason}))},{
    planId:scope.planId,baseRevision:proposal.base_revision,operation:snap.operation,targetTaskIds:snap.targetTaskIds,
    userInstruction:'',requestId:snap.requestId,
  },base.snapshot.tasks)
  // A persisted historical diff must agree with the authoritative base snapshot.
  if(!isDeepStrictEqual(checked.changes,snap.changes)||!isDeepStrictEqual(checked.affectedTaskIds,snap.affectedTaskIds))
    return fail(422,'PROPOSAL_INVALID','历史差异与固定版本不一致。')
  const tasks=new Map(base.snapshot.tasks.map(task=>[task.id,task]))
  const aliases=new Map(checked.changes.filter(change=>change.action==='add').map(change=>[change.taskId,randomUUID()]))
  for(const change of checked.changes){
    if(!change.after){tasks.delete(change.taskId);continue}
    const id=aliases.get(change.taskId)??change.taskId
    tasks.set(id,{...change.after,id,dependsOn:change.after.dependsOn.map(dependency=>aliases.get(dependency)??dependency)})
  }
  const validated=parseProductionTasks([...tasks.values()],true)
  try{await new ProductionPlans(db,scope.projectId).validateWorkflowReferences(validated)}
  catch(error){if(error instanceof ProductionPlanError&&error.code==='NOT_FOUND')
    return fail(409,'PROPOSAL_STALE_WORKFLOW','Workflow 固定版本不可用或已归档。')
    throw error}
  const draft={...plan.draft,tasks:validated}
  const after=new Map(validated.map(task=>[task.id,task]))
  const changes=checked.changes.map(change=>{
    const alias=aliases.has(change.taskId)?change.taskId:null
    const taskId=aliases.get(change.taskId)??change.taskId
    return {taskId,alias,before:change.before,after:after.get(taskId)??null}
  })
  return {draft,changes}
}

export async function getProposalReview(db:PoolClient,scope:Scope,enabled:boolean){
  const {plan,proposal}=await load(db,scope,false)
  let conflict:null|{code:string;message:string}=null
  if(enabled&&!proposal.decision){
    try{await targetDraft(db,scope,plan,proposal)}
    catch(error){if(!(error instanceof ProductionPlanError))throw error;conflict={code:error.code,message:error.message}}
  }
  return {enabled,status:proposal.decision??(conflict?'stale':'pending'),conflict,draftVersion:plan.draft_version,
    decisionActor:proposal.decided_by,decisionTime:proposal.decided_at}
}

export async function decideProposal(db:PoolClient,repos:PostgresRepositorySet,scope:Scope,actor:string,key:string,
  action:'apply'|'reject',body:Record<string,unknown>){
  if(action==='apply'?(Object.keys(body).length!==1||!revision(body.expectedDraftVersion)):Object.keys(body).length!==0)
    return fail(422,'PROPOSAL_INPUT','审核请求字段无效。')
  const service='ProductionProposalDecision',operation='decision'
  const receiptKey=hash([actor,key]),payloadHash=hash([scope.planId,scope.proposalId,action,body.expectedDraftVersion??null])
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify([scope.projectId,service,receiptKey])])
  const prior=await repos.journal.findReceipt(scope.projectId,service,operation,receiptKey)
  if(prior){
    if(prior.payload_hash!==payloadHash)return fail(409,'IDEMPOTENCY_CONFLICT','请求键已用于其他审核操作。')
    const {lineage,...previous}=prior.result_snapshot
    void lineage
    return {...previous,replayed:true}
  }
  const {plan,proposal}=await load(db,scope,true)
  if(proposal.decision)return fail(409,'PROPOSAL_ALREADY_DECIDED','此建议已审核。')
  let draftVersion:null|number=null
  let applied:Awaited<ReturnType<typeof targetDraft>>|null=null
  if(action==='apply'){
    if(plan.draft_version!==body.expectedDraftVersion)return fail(409,'PROPOSAL_DRAFT_VERSION','草稿已更新，请重新读取。')
    applied=await targetDraft(db,scope,plan,proposal)
    draftVersion=plan.draft_version+1
    await db.query('UPDATE production_plans SET draft=$3,draft_version=$4,updated_at=now() WHERE project_id=$1 AND id=$2',
      [scope.projectId,scope.planId,applied.draft,draftVersion])
  }
  const status=action==='apply'?'applied':'rejected'
  const {rows}=await db.query<{decided_at:Date}>(`UPDATE production_plan_proposals SET decision=$4,decided_by=$5,decided_at=now()
    WHERE project_id=$1 AND plan_id=$2 AND id=$3 AND decision IS NULL RETURNING decided_at`,[...args(scope),status,actor])
  if(!rows[0])return fail(409,'PROPOSAL_ALREADY_DECIDED','此建议已审核。')
  const result={id:scope.proposalId,status,decisionActor:actor,decisionTime:rows[0].decided_at.toISOString(),draftVersion}
  const decisionId=randomUUID()
  const lineage=applied&&draftVersion!==null?{
    schemaVersion:1,planId:scope.planId,proposalId:scope.proposalId,baseRevision:proposal.base_revision,
    briefRevision:proposal.brief_revision,decisionId,actorId:actor,decidedAt:result.decisionTime,draftVersion,
    beforeFingerprint:fingerprint(plan.draft),appliedFingerprint:fingerprint(applied.draft),changes:applied.changes,
  }:null
  await repos.journal.recordReceipt(scope.projectId,{id:decisionId,service,operationName:operation,idempotencyKey:receiptKey,
    payloadHash,resultSnapshot:lineage?{...result,lineage}:result,actorId:actor,committedAt:result.decisionTime})
  return {...result,replayed:false}
}

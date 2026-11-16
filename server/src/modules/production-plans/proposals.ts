import type {DbExecutor} from '../../persistence/postgres.ts'
import type {validateProposal} from '../agent-runtime/proposal-contract.ts'
import {ProductionPlanError} from './service.ts'

export type ProposalSnapshot=ReturnType<typeof validateProposal>&{
  briefRevision:number;requestId:string;source:'agent';schemaVersion:1;createdBy:string;contextFingerprint:string
}

const pageSize=20
type Scope={projectId:string;planId:string}
const missing=()=>new ProductionPlanError(404,'NOT_FOUND','Production plan or proposal is unavailable.')
const fields=`p.id,p.base_revision AS "baseRevision",p.brief_revision AS "briefRevision",
  p.created_at AS "createdAt",coalesce(p.decision,'pending') AS status,
  p.snapshot->>'createdBy' AS "createdBy",p.snapshot->>'summary' AS summary,
  p.snapshot->>'operation' AS operation,jsonb_array_length(p.snapshot->'changes') AS "changeCount"`
const scopeFilter=`p.project_id=$1 AND p.plan_id=$2 AND p.snapshot @> '{"source":"agent","schemaVersion":1}'::jsonb`

export async function listProposals(db:DbExecutor,scope:Scope,after:string|null){
  const args=[scope.projectId,scope.planId]
  const plan=await db.query('SELECT 1 FROM production_plans WHERE project_id=$1 AND id=$2',args)
  if(!plan.rowCount)throw missing()
  if(after){
    const cursor=await db.query(`SELECT 1 FROM production_plan_proposals p WHERE ${scopeFilter} AND p.id=$3`,[...args,after])
    if(!cursor.rowCount)throw missing()
  }
  const {rows}=await db.query(`SELECT ${fields} FROM production_plan_proposals p WHERE ${scopeFilter}
    AND ($3::text IS NULL OR (p.created_at,p.id)<(SELECT c.created_at,c.id FROM production_plan_proposals c
      WHERE c.project_id=$1 AND c.plan_id=$2 AND c.id=$3))
    ORDER BY p.created_at DESC,p.id DESC LIMIT ${pageSize+1}`,[...args,after])
  return {items:rows.slice(0,pageSize),nextAfter:rows.length>pageSize?String(rows[pageSize-1]!.id):null}
}

export async function getProposal(db:DbExecutor,scope:Scope,id:string){
  const {rows}=await db.query(`SELECT ${fields},p.snapshot FROM production_plan_proposals p
    WHERE ${scopeFilter} AND p.id=$3`,[scope.projectId,scope.planId,id])
  const row=rows[0]
  if(!row)throw missing()
  const {snapshot,...metadata}=row
  return {...snapshot as ProposalSnapshot,...metadata,id,projectId:scope.projectId,planId:scope.planId}
}

export async function insertProposal(db:DbExecutor,scope:Scope,id:string,snapshot:ProposalSnapshot){
  await db.query(`INSERT INTO production_plan_proposals(project_id,plan_id,id,brief_revision,base_revision,snapshot)
    VALUES($1,$2,$3,$4,$5,$6)`,[scope.projectId,scope.planId,id,snapshot.briefRevision,snapshot.baseRevision,snapshot])
  return getProposal(db,scope,id)
}

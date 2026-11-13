import type {Pool} from 'pg'
import {withTransaction} from '../../persistence/postgres.ts'
import {AuthorizationService} from '../authorization/service.ts'

/** Explicit operator action after repairing infrastructure. No force success or Executor replay. */
export async function queueKnownOutputRecovery(pool:Pool,projectId:string,executionId:string,actorId:string){
  return withTransaction(pool,async({client})=>{
    const role=await new AuthorizationService().authorizeProject(client,actorId,projectId,'workflow.execute',true)
    if(role!=='owner')throw new Error('Owner authorization is required for recovery.')
    const job=await client.query("SELECT id FROM server_workflow_jobs WHERE project_id=$1 AND execution_id=$2 AND state='outcome_unknown' FOR UPDATE",[projectId,executionId]);if(!job.rowCount)return false
    const unknown=await client.query("SELECT 1 FROM workflow_node_attempts WHERE project_id=$1 AND execution_id=$2 AND state='outcome_unknown'",[projectId,executionId]);if(unknown.rowCount)return false
    const ops=await client.query("UPDATE workflow_output_operations SET state='frozen',error_code=NULL,recovery_owner=NULL,recovery_fencing_token=NULL,recovery_lease_expires_at=NULL,updated_at=now() WHERE project_id=$1 AND execution_id=$2 AND state='recovery_blocked' AND staging_payload IS NOT NULL RETURNING operation_id",[projectId,executionId]);if(!ops.rowCount)return false
    await client.query("UPDATE server_workflow_jobs SET state='queued',updated_at=now() WHERE project_id=$1 AND execution_id=$2",[projectId,executionId])
    return true
  })
}

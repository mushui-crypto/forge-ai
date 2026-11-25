export type AgentRecovery = {
  actions: ('resume'|'rerun'|'edit')[]
  reason: string
}

export const safeResumePredicate = `NOT EXISTS (
  SELECT 1 FROM agent_invocations i WHERE i.project_id=j.project_id AND i.task_run_id=j.task_run_id
    AND i.status IN ('pending','outcome_unknown')
) AND NOT EXISTS (
  SELECT 1 FROM task_runs t, jsonb_array_elements(t.payload->'steps') step
  WHERE t.project_id=j.project_id AND t.id=j.task_run_id AND step->>'status'='running'
)`

export async function recoveryForRun(db:Pick<import('pg').PoolClient,'query'>,projectId:string,runId:string):Promise<AgentRecovery>{
  const {rows:[job]}=await db.query<{state:string;safe:boolean;plain:boolean;referenceMissing:boolean;last_error:string|null}>(`
    SELECT j.state,j.last_error,
      (d.payload->'director'->>'referenceMaterialId' IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM material_metadata m WHERE m.project_id=j.project_id
          AND m.material_id=d.payload->'director'->>'referenceMaterialId' AND m.storage_key IS NOT NULL
          AND m.payload->>'storageState' IN ('verified','referenced')
      )) AS "referenceMissing",(${safeResumePredicate}) AS safe,
      (c.id IS NOT NULL AND d.payload ? 'director'
        AND d.payload->'director'->'generation' IS NULL AND d.payload->'director'->'fixedInputs' IS NULL
        AND NOT EXISTS (SELECT 1 FROM agent_conversation_runs newer JOIN task_runs nr ON nr.id=newer.task_run_id
          JOIN task_runs current_run ON current_run.id=j.task_run_id
          WHERE newer.message_id=l.message_id AND (nr.created_at,nr.id)>(current_run.created_at,current_run.id))
        AND NOT EXISTS (SELECT 1 FROM agent_invocations i WHERE i.project_id=j.project_id
          AND i.task_run_id=j.task_run_id AND i.kind='tool')) AS plain
    FROM server_agent_jobs j LEFT JOIN agent_conversation_runs l USING(project_id,task_run_id)
    LEFT JOIN agent_conversations c ON c.project_id=l.project_id AND c.id=l.conversation_id AND c.deleted_at IS NULL
    LEFT JOIN agent_run_details d ON d.project_id=j.project_id AND d.task_run_id=j.task_run_id
    WHERE j.project_id=$1 AND j.task_run_id=$2`,[projectId,runId])
  if(job?.state==='paused')return job.safe?{actions:['resume'],reason:'可从已保存的执行进度继续。'}:{actions:[],reason:'存在未解决的调用，无法安全继续。'}
  if(job?.state==='outcome_unknown'&&job.referenceMissing)return {actions:['edit'],reason:'原参考素材已不可用。请重新选择素材。'}
  if(job?.state==='outcome_unknown')return job.plain
    ?{actions:['rerun','edit'],reason:'执行中断。原调用结果和费用可能未知。'}
    :{actions:['edit'],reason:'执行中断。请检查任务结果和引用后修改指令再执行。'}
  if(job?.state==='failed')return {actions:['edit'],reason:job.last_error==='STORAGE_UNAVAILABLE'?'对象存储不可用，请检查服务配置。':'任务未完成。当前执行路径不支持安全重试，请检查执行记录后修改指令。'}
  return {actions:[],reason:''}
}

export type AgentRecovery = {
  actions: ('resume'|'rerun'|'edit')[]
  reason: string
}

export const safeResumePredicate = `NOT EXISTS (
  SELECT 1 FROM agent_invocations i WHERE i.project_id=j.project_id AND i.task_run_id=j.task_run_id
    AND (i.status IN ('pending','outcome_unknown') OR (d.payload->'director' ? 'directSkill' AND i.status='failed'))
) AND NOT EXISTS (
  SELECT 1 FROM task_runs t, jsonb_array_elements(t.payload->'steps') step
  WHERE t.project_id=j.project_id AND t.id=j.task_run_id AND (step->>'status'='running' OR (d.payload->'director' ? 'directSkill' AND step->>'status' NOT IN ('pending','succeeded')))
)`

export async function recoveryForRun(db:Pick<import('pg').PoolClient,'query'>,projectId:string,runId:string):Promise<AgentRecovery>{
  const {rows:[job]}=await db.query<{state:string;safe:boolean;directSkill:boolean;plain:boolean;checkpoint:boolean;referenceMissing:boolean;assetVersionMissing:boolean;last_error:string|null}>(`
    SELECT j.state,j.last_error,d.payload->'director' ? 'directSkill' AS "directSkill",
      EXISTS(SELECT 1 FROM agent_director_reply_previews p WHERE p.task_run_id=j.task_run_id AND p.content<>''
        AND (j.state='cancelled' OR EXISTS(SELECT 1 FROM agent_invocations i
          WHERE i.project_id=j.project_id AND i.task_run_id=j.task_run_id AND i.status='failed'
          AND i.payload->'diagnostic'->>'failureReason'='output_length_cutoff'))) AS checkpoint,
      (d.payload->'director'->>'referenceMaterialId' IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM material_metadata m WHERE m.project_id=j.project_id
          AND m.material_id=d.payload->'director'->>'referenceMaterialId' AND m.storage_key IS NOT NULL
          AND m.payload->>'storageState' IN ('verified','referenced')
      )) AS "referenceMissing",(${safeResumePredicate}) AS safe,
      EXISTS (
        SELECT 1 FROM task_runs t
        CROSS JOIN LATERAL jsonb_array_elements(CASE
          WHEN jsonb_typeof(t.payload #> '{contextSnapshot,assets}')='array' THEN t.payload #> '{contextSnapshot,assets}'
          ELSE '[]'::jsonb END) AS selected(asset)
        WHERE t.project_id=j.project_id AND t.id=j.task_run_id
          AND NOT EXISTS (
            SELECT 1 FROM asset_versions v JOIN assets a ON a.project_id=v.project_id AND a.id=v.asset_id AND a.deleted_at IS NULL
            WHERE v.project_id=j.project_id AND v.id=selected.asset #>> '{version,id}'
          )
      ) AS "assetVersionMissing",
      (c.id IS NOT NULL AND d.payload ? 'director'
        AND d.payload->'director'->'generation' IS NULL AND d.payload->'director'->'fixedInputs' IS NULL
        AND NOT EXISTS (SELECT 1 FROM agent_conversation_runs newer JOIN task_runs nr ON nr.id=newer.task_run_id
          JOIN task_runs current_run ON current_run.id=j.task_run_id
          WHERE newer.message_id=l.message_id AND (nr.created_at,nr.id)>(current_run.created_at,current_run.id))
        AND NOT EXISTS (SELECT 1 FROM agent_invocations i WHERE i.project_id=j.project_id
          AND i.task_run_id=j.task_run_id AND i.kind='tool'
          AND NOT (d.payload->'director' ? 'directSkill' AND j.state IN ('failed','cancelled') AND i.status='failed'
            AND i.payload #> '{diagnostic,retrySafe}' IS NOT DISTINCT FROM 'true'::jsonb
            AND (i.payload->>'error' IS DISTINCT FROM 'ASSET_WORKER_BUSY'
              OR i.payload #>> '{diagnostic,workerRejectionCode}' IS NOT DISTINCT FROM 'ASSET_WORKER_BUSY')))) AS plain
    FROM server_agent_jobs j LEFT JOIN agent_conversation_runs l USING(project_id,task_run_id)
    LEFT JOIN agent_conversations c ON c.project_id=l.project_id AND c.id=l.conversation_id AND c.deleted_at IS NULL
    LEFT JOIN agent_run_details d ON d.project_id=j.project_id AND d.task_run_id=j.task_run_id
    WHERE j.project_id=$1 AND j.task_run_id=$2`,[projectId,runId])
  if(job?.state==='paused')return job.safe?{actions:['resume'],reason:'可从已保存的执行进度继续。'}:{actions:[],reason:'存在未解决的调用，无法安全继续。'}
  if(job?.state==='outcome_unknown'&&job.referenceMissing)return {actions:['edit'],reason:'原参考素材已不可用。请重新选择素材。'}
  if(job?.state==='outcome_unknown'&&job.assetVersionMissing)return {actions:['edit'],reason:'原固定资产版本已不可用。请重新选择版本后执行。'}
  if(job?.state==='outcome_unknown')return job.plain
    ?{actions:['rerun'],reason:'执行中断。原调用结果和费用可能未知。'}
    :{actions:[],reason:'执行中断。已有成果保留，当前无法从中断位置继续。'}
  if(job?.plain&&(job.checkpoint||job.directSkill)&&!job.referenceMissing&&!job.assetVersionMissing&&['failed','cancelled'].includes(job.state))
    return {actions:['rerun'],reason:'重新执行会从原始需求开始，产生新的调用记录。'}
  if(job?.state==='failed'){
    if(job.last_error==='STORAGE_UNAVAILABLE')return {actions:[],reason:'对象存储不可用，请检查服务配置。'}
    if(job.last_error==='MODEL_NOT_CONFIGURED')return {actions:['edit'],reason:'所选模型不可用，请检查模型配置后执行。'}
    return {actions:[],reason:'当前执行路径不支持安全重试。已完成成果仍可使用。'}
  }
  return {actions:[],reason:''}
}

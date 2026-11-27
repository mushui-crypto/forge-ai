import { fallbackReplySuggestedActions, type DirectorSuggestedAction } from '../../../../src/agent/suggested-actions.ts'
import type { ArtifactMetadata } from '../../../../src/agent/artifact.ts'
import { canvasInputSeparator, collectCanvasInputs } from './canvas-inputs.ts'
import type { CanvasObject } from '../../../../src/infrastructure/repository/domain.ts'
import type { CanvasNodeRun } from '../../../../src/infrastructure/repository/canvas-generation.ts'
import { parseProjectContextProposal, parseProjectContextProposalResolution } from '../../../../src/agent/project-context-proposal.ts'
import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'

type Executor = Pick<PoolClient,'query'>
export type DirectorConversation = {id:string;projectId:string;canvasId:string;title:string;createdBy:string;createdAt:string;lastMessageAt:string}
export type DirectorMessage = {id:string;role:'user'|'assistant';kind:'prompt'|'clarification'|'reply';content:string;createdAt:string;runId?:string|null;suggestedActions?:DirectorSuggestedAction[]|null;artifact?:ArtifactMetadata|null}
const projection='id,project_id AS "projectId",canvas_id AS "canvasId",title,created_by AS "createdBy",created_at AS "createdAt",last_message_at AS "lastMessageAt"'

// Legacy workers inserted the marker and message in one transaction. Use that identity
// only for mixed-version previews and only when it identifies a unique pair.
const messageProjection=`WITH replies AS (
    SELECT a.task_run_id,a.message_id,a.xmin AS insertion_xid,l.message_id AS prompt_id
    FROM agent_conversation_replies a
    JOIN agent_conversation_runs l ON l.task_run_id=a.task_run_id
    WHERE l.project_id=$1 AND l.conversation_id=$2
  ), legacy_candidates AS (
    SELECT a.task_run_id,m.id,
      count(*) OVER (PARTITION BY a.task_run_id) AS candidate_messages,
      count(*) OVER (PARTITION BY m.id) AS candidate_runs
    FROM replies a
    JOIN agent_director_reply_previews p ON p.task_run_id=a.task_run_id
    JOIN agent_messages prompt ON prompt.id=a.prompt_id
    JOIN agent_messages m ON m.project_id=$1 AND m.conversation_id=$2
      AND m.role='assistant' AND m.xmin=a.insertion_xid
      AND (m.created_at,m.id)>(prompt.created_at,prompt.id)
    WHERE a.message_id IS NULL AND NOT EXISTS (SELECT 1 FROM replies named WHERE named.message_id=m.id)
  )
  SELECT m.id,m.role,m.kind,m.content,m.artifact_metadata AS artifact,m.suggested_actions AS "suggestedActions",m.created_at AS "createdAt",COALESCE(a.task_run_id,l.task_run_id) AS "runId"
  FROM agent_messages m
  LEFT JOIN replies a ON a.message_id=m.id
  LEFT JOIN legacy_candidates l ON l.id=m.id AND l.candidate_messages=1 AND l.candidate_runs=1
  WHERE m.project_id=$1 AND m.conversation_id=$2 ORDER BY m.created_at,m.id`

const progressProjection=`WITH scope AS (
    SELECT l.task_run_id,r.payload,j.id AS job_id,j.state AS job_state,d.payload->'director'->>'continueFrom' AS parent FROM agent_conversation_runs l
    JOIN task_runs r ON r.project_id=l.project_id AND r.id=l.task_run_id
    LEFT JOIN agent_run_details d ON d.project_id=l.project_id AND d.task_run_id=l.task_run_id
    LEFT JOIN server_agent_jobs j ON j.project_id=l.project_id AND j.task_run_id=l.task_run_id
    WHERE l.project_id=$1 AND l.conversation_id=$2
  ), events AS (
    SELECT s.task_run_id,'job:'||e.id AS id,e.event_type AS type,e.occurred_at AS at,NULL::timestamptz AS ended,NULL::text AS status
    FROM scope s JOIN server_agent_job_events e ON e.project_id=$1 AND e.job_id=s.job_id
    WHERE e.event_type IN ('claimed','director_context_read','director_knowledge_started','director_knowledge_finished','paused','completed','failed','cancelled','outcome_unknown')
    UNION ALL
    SELECT s.task_run_id,'invocation:'||i.id,
      CASE WHEN i.kind='model' THEN i.payload->>'name'
        WHEN i.payload->>'name' IN ('project_context.get','asset_skill.execute','workflow.query','canvas_object.create_text','canvas_object.generate_image') THEN i.payload->>'name'
        ELSE 'tool' END,
      i.started_at,i.completed_at,i.status
    FROM scope s JOIN agent_invocations i ON i.project_id=$1 AND i.task_run_id=s.task_run_id
    WHERE i.kind='tool' OR i.kind='model' AND i.payload->>'name' IN ('director.plan','director.reply','director.content','image.generate')
    UNION ALL
    SELECT s.task_run_id,'workflow:'||e.id,'workflow.'||e.event_type,e.occurred_at,NULL::timestamptz,NULL::text
    FROM scope s JOIN workflow_executions w ON w.project_id=$1
      AND (w.task_run_id=s.task_run_id OR (s.payload->'workflowExecutionIds') ? w.id)
    JOIN server_workflow_jobs j ON j.project_id=w.project_id AND j.execution_id=w.id
    JOIN server_workflow_job_events e ON e.project_id=j.project_id AND e.job_id=j.id
    WHERE e.event_type IN ('claimed','waiting_approval','completed','failed','cancelled','outcome_unknown')
  )
  SELECT s.task_run_id AS "runId",left(p.content,12000) AS preview,
    CASE WHEN s.parent IS NOT NULL OR s.job_state IN ('failed','cancelled','outcome_unknown') THEN p.content END AS partial,p.updated_at AS "previewUpdatedAt",
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id',e.id,'type',e.type,'at',e.at,'endedAt',e.ended,'status',e.status)
      ORDER BY e.at,e.id) FROM events e WHERE e.task_run_id=s.task_run_id),'[]') AS events
  FROM scope s LEFT JOIN agent_director_reply_previews p ON p.task_run_id=s.task_run_id
    AND NOT EXISTS (SELECT 1 FROM agent_conversation_replies a WHERE a.task_run_id=s.task_run_id)`

type Delivery={id:string;kind:'text'|'image'|'asset-version'|'asset-candidate';name:string|null;text:string|null;version:number|null;canvasObjectId:string|null;materialId:string|null;width:number|null;height:number|null}

export const deliveryProjection=`SELECT o.id,'text' AS kind,o.payload#>>'{content,name}' AS name,
    o.payload#>>'{content,text}' AS text, NULL::integer AS version,o.id AS "canvasObjectId",NULL::text AS "materialId",
    (o.payload#>>'{size,width}')::double precision AS width,(o.payload#>>'{size,height}')::double precision AS height
  FROM canvas_objects o
  WHERE o.project_id=$1 AND o.payload#>>'{source,taskRunId}'=r.id AND o.payload->>'kind'='text'
    AND EXISTS (SELECT 1 FROM agent_invocations i WHERE i.project_id=o.project_id AND i.task_run_id=r.id
      AND i.kind='tool' AND i.status='succeeded' AND i.payload#>>'{output,documentId}'=o.document_id
      AND (i.payload#>>'{output,id}'=o.id OR (i.payload#>'{output,objectIds}') ? o.id))
  UNION ALL
  SELECT receipt.id,'image',COALESCE(candidate->>'name',i.payload#>>'{output,name}',i.payload#>>'{input,parameters,name}',o.payload#>>'{content,name}'),
    NULL,NULL,CASE WHEN o.payload#>>'{content,material,id}'=receipt.material_id THEN o.id END,receipt.material_id,
    COALESCE(i.payload#>>'{output,width}',o.payload#>>'{size,width}',candidate_slot.slot->>'width')::double precision,
    COALESCE(i.payload#>>'{output,height}',o.payload#>>'{size,height}',candidate_slot.slot->>'height')::double precision
  FROM agent_invocations i
  LEFT JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(i.payload#>'{output,candidates}')='array' THEN i.payload#>'{output,candidates}' END
  ) WITH ORDINALITY AS c(candidate, ord) ON true
  CROSS JOIN LATERAL (SELECT COALESCE(candidate->>'id',i.payload#>>'{output,id}') AS id,
    CASE WHEN candidate IS NULL THEN i.payload#>>'{output,materialId}' ELSE candidate->>'materialId' END AS material_id) receipt
  LEFT JOIN agent_run_details rd ON rd.task_run_id=i.task_run_id AND rd.project_id=i.project_id
  LEFT JOIN LATERAL (
    SELECT CASE WHEN candidate IS NOT NULL AND jsonb_typeof(rd.payload#>'{director,generation,slots}')='array'
      THEN rd.payload#>'{director,generation,slots}'->COALESCE(
        CASE WHEN (candidate->>'slotIndex') ~ '^[0-9]+$' THEN (candidate->>'slotIndex')::int END,
        (ord::int - 1)) END AS slot
  ) candidate_slot ON true
  LEFT JOIN command_receipts acc ON i.payload#>>'{output,kind}'='canvas_image_candidates'
    AND acc.project_id=i.project_id AND acc.service='CanvasGeneration' AND acc.operation_name='accept' AND acc.idempotency_key=i.task_run_id
  LEFT JOIN LATERAL (
    SELECT CASE
      WHEN jsonb_typeof(acc.result_snapshot->'ids')='array' THEN acc.result_snapshot->'ids'
      WHEN acc.id IS NOT NULL AND jsonb_typeof(i.payload#>'{output,candidates}')='array'
        AND jsonb_array_length(i.payload#>'{output,candidates}') BETWEEN 1 AND 4 THEN (
        SELECT to_jsonb(subset.ids)
        FROM generate_series(1, (1 << jsonb_array_length(i.payload#>'{output,candidates}')) - 1) AS mask
        CROSS JOIN LATERAL (
          SELECT array_agg(elem->>'id' ORDER BY (elem->>'id') COLLATE "C") AS ids,
            '[' || string_agg(to_json(elem->>'id')::text, ',' ORDER BY (elem->>'id') COLLATE "C") || ']' AS canonical
          FROM jsonb_array_elements(i.payload#>'{output,candidates}') WITH ORDINALITY AS t(elem, pos)
          WHERE (mask & (1 << (pos::int - 1))) <> 0 AND elem->>'id' IS NOT NULL
        ) subset
        WHERE subset.canonical IS NOT NULL
          AND encode(sha256(convert_to(subset.canonical, 'UTF8')), 'hex') = acc.payload_hash
        LIMIT 1
      )
    END AS ids
  ) accepted ON i.payload#>>'{output,kind}'='canvas_image_candidates'
  LEFT JOIN canvas_objects o ON o.id=receipt.id AND o.project_id=i.project_id AND o.payload->>'kind' IN ('image','reference')
    AND o.document_id=COALESCE(i.payload#>>'{output,documentId}',i.payload#>>'{input,parameters,documentId}',rd.payload#>>'{director,canvasId}')
  WHERE i.project_id=$1 AND i.task_run_id=r.id AND i.kind='tool' AND i.status='succeeded'
    AND i.payload->>'name'='canvas_object.generate_image' AND receipt.material_id IS NOT NULL
    AND (i.payload#>>'{output,kind}'='canvas_object' OR
      (i.payload#>>'{output,kind}'='canvas_image_candidates' AND candidate IS NOT NULL AND accepted.ids ? receipt.id))
  UNION
  SELECT v.id,CASE WHEN i.payload->'output'->>'kind'='asset_version_candidate' THEN 'asset-candidate' ELSE 'asset-version' END,
    a.payload->>'name',NULL::text,v.version_number,i.payload->'output'->>'canvasGroupId',
    COALESCE(v.payload->'material'->>'id',i.payload->'output'->>'materialId'),NULL::double precision,NULL::double precision
  FROM agent_invocations i
  JOIN asset_versions v ON v.project_id=i.project_id AND v.id=i.payload->'output'->>'versionId'
    AND v.asset_id=i.payload->'output'->>'assetId'
  JOIN assets a ON a.project_id=v.project_id AND a.id=v.asset_id
  WHERE i.project_id=$1 AND i.task_run_id=r.id AND i.kind='tool' AND i.status='succeeded'
    AND i.payload->'output'->>'kind' IN ('asset_version','asset_version_candidate')
  ORDER BY id`

const runProjection=`SELECT r.id,r.task_id AS "taskId",r.status,r.payload->'steps' AS steps,l.message_id AS "messageId",
    CASE WHEN detail.payload->'director' ? 'directSkill' THEN jsonb_strip_nulls(jsonb_build_object(
      'skill',detail.payload #>> '{director,directSkill,skill}', 'label',detail.payload #>> '{director,directSkill,label}',
      'sourceName',detail.payload #>> '{director,directSkill,sourceName}')) END AS "directSkill",
    CASE WHEN EXISTS(SELECT 1 FROM agent_messages m WHERE m.project_id=l.project_id AND m.id=l.message_id AND m.content='将引用的完整策划转换为制作画布。') THEN detail.payload->'director'->>'quotedReplyId' END AS "conversionSourceId",
    CASE WHEN detail.payload->'director'->'productionPlanResult'->>'planId' IS NOT NULL THEN detail.payload->'director'->'productionPlanResult' END AS "productionPlanResult",
    j.state AS "jobState",detail.payload->'director'->>'continueFrom' AS "continueFrom",
    CASE WHEN j.state='cancelled' OR (j.state IN ('running','queued') AND j.control_requested='cancel') THEN 'user_cancelled'
      WHEN j.last_error='Worker lease expired; execution was not replayed.' THEN 'worker_interrupted'
      ELSE (SELECT i.payload->'diagnostic'->>'failureReason' FROM agent_invocations i
      WHERE i.project_id=l.project_id AND i.task_run_id=l.task_run_id AND i.kind='model'
        AND i.status IN ('failed','outcome_unknown') ORDER BY i.started_at DESC LIMIT 1) END AS "failureReason",
    ARRAY(SELECT jsonb_build_object('id',d.id,'kind',d.kind,'name',d.name,'version',d.version,'canvasObjectId',d."canvasObjectId",'materialId',d."materialId",'width',d.width,'height',d.height) FROM (${deliveryProjection}) d) AS deliveries,
    (SELECT CASE WHEN count(*) FILTER (WHERE n.status='succeeded')>0 THEN 'partial' ELSE 'failed' END
      FROM workflow_executions w JOIN workflow_node_runs n ON n.project_id=w.project_id AND n.execution_id=w.id
      WHERE w.project_id=r.project_id AND (w.task_run_id=r.id OR (r.payload->'workflowExecutionIds') ? w.id)
      HAVING count(*) FILTER (WHERE n.status='failed')>0) AS "workflowFailure",
    CASE WHEN j.state IN ('running','queued') THEN j.control_requested END AS "controlRequested",
    CASE WHEN j.last_error IN ('STORAGE_UNAVAILABLE','MODEL_NOT_CONFIGURED') THEN j.last_error END AS "configurationError",r.payload->>'startedAt' AS "startedAt",r.completed_at AS "completedAt"
    FROM agent_conversation_runs l JOIN task_runs r ON r.id=l.task_run_id AND r.project_id=l.project_id
    LEFT JOIN agent_run_details detail ON detail.project_id=r.project_id AND detail.task_run_id=r.id
    LEFT JOIN server_agent_jobs j ON j.project_id=r.project_id AND j.task_run_id=r.id
    WHERE l.project_id=$1 AND l.conversation_id=$2 ORDER BY r.created_at,r.id`

const usageProjection=`SELECT i.id,i.task_run_id AS "runId",i.payload->>'name' AS name,i.status,
    i.payload->>'model' AS model,i.usage,
    CASE WHEN i.payload->>'name'='director.plan' AND i.status='succeeded' THEN i.payload->'diagnostic'->>'intent' END AS intent
    FROM agent_conversation_runs l JOIN agent_invocations i ON i.project_id=l.project_id AND i.task_run_id=l.task_run_id
    WHERE l.project_id=$1 AND l.conversation_id=$2 AND i.kind='model' AND i.provider='tokenbox'
    ORDER BY i.started_at,i.id`

export class ConversationRepository {
  private readonly db:Executor
  constructor(db:Executor) { this.db=db }

  async list(projectId:string, before?:string) {
    const rows=await this.db.query<DirectorConversation>(`SELECT ${projection} FROM agent_conversations
      WHERE project_id=$1 AND deleted_at IS NULL AND ($2::text IS NULL OR id<$2) ORDER BY id DESC LIMIT 51`,[projectId,before??null])
    return {conversations:rows.rows.slice(0,50),nextCursor:rows.rows.length>50?rows.rows[49]!.id:null}
  }
  async get(projectId:string,id:string,lock=false) {
    const {rows}=await this.db.query<DirectorConversation>(
      `SELECT ${projection} FROM agent_conversations WHERE project_id=$1 AND id=$2 AND deleted_at IS NULL${lock?' FOR UPDATE':''}`,[projectId,id])
    return rows[0]
  }
  async updateHistory(projectId:string,id:string,title:string|null) {
    const {rowCount}=await this.db.query(
      `UPDATE agent_conversations
       SET title=COALESCE($3::text,title),deleted_at=CASE WHEN $3::text IS NULL THEN clock_timestamp() ELSE NULL END
       WHERE project_id=$1 AND id=$2 AND deleted_at IS NULL`,[projectId,id,title])
    return Boolean(rowCount)
  }
  async create(projectId:string,actorId:string,canvasId:string,title:string) {
    const {rows}=await this.db.query<DirectorConversation>(
      `INSERT INTO agent_conversations(id,project_id,created_by,canvas_id,title) VALUES ($1,$2,$3,$4,$5) RETURNING ${projection}`,
      [randomUUID(),projectId,actorId,canvasId,title])
    return rows[0]!
  }
  async append(projectId:string,conversationId:string,role:DirectorMessage['role'],kind:DirectorMessage['kind'],content:string,artifact?:ArtifactMetadata,suggestedActions?:DirectorSuggestedAction[]) {
    const id=randomUUID()
    await this.db.query('INSERT INTO agent_messages(id,project_id,conversation_id,role,kind,content,artifact_metadata,suggested_actions,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,clock_timestamp())',
      [id,projectId,conversationId,role,kind,content,artifact??null,suggestedActions?JSON.stringify(suggestedActions):null])
    await this.db.query('UPDATE agent_conversations SET last_message_at=clock_timestamp() WHERE project_id=$1 AND id=$2',[projectId,conversationId])
    return id
  }
  async appendReply(projectId:string,conversationId:string,runId:string,kind:'reply'|'clarification',content:string,artifact?:ArtifactMetadata,suggestedActions?:DirectorSuggestedAction[]) {
    const marker=await this.db.query(`INSERT INTO agent_conversation_replies(task_run_id)
      SELECT task_run_id FROM agent_conversation_runs WHERE project_id=$1 AND conversation_id=$2 AND task_run_id=$3
      ON CONFLICT DO NOTHING RETURNING task_run_id`,[projectId,conversationId,runId])
    if(marker.rowCount){
      const actions=suggestedActions??fallbackReplySuggestedActions(content,kind)
      const messageId=await this.append(projectId,conversationId,'assistant',kind,content,artifact,actions)
      await this.db.query('UPDATE agent_conversation_replies SET message_id=$2 WHERE task_run_id=$1',[runId,messageId])
      await this.discardReplyPreview(projectId,runId)
    }
  }
  async saveReplyPreview(projectId:string,runId:string,content:string) {
    await this.db.query(`INSERT INTO agent_director_reply_previews(task_run_id,content)
      SELECT l.task_run_id,$3 FROM agent_conversation_runs l
      WHERE l.project_id=$1 AND l.task_run_id=$2 AND NOT EXISTS (
        SELECT 1 FROM agent_conversation_replies a WHERE a.task_run_id=l.task_run_id
      )
      ON CONFLICT (task_run_id) DO UPDATE SET content=EXCLUDED.content,updated_at=clock_timestamp()
      WHERE char_length(agent_director_reply_previews.content)<char_length(EXCLUDED.content)`,[projectId,runId,content])
  }

  async discardReplyPreview(projectId:string,runId:string) {
    await this.db.query(`DELETE FROM agent_director_reply_previews p USING agent_conversation_runs l
      WHERE p.task_run_id=l.task_run_id AND l.project_id=$1 AND l.task_run_id=$2`,[projectId,runId])
  }

  async linkRun(projectId:string,conversationId:string,messageId:string,runId:string) {
    await this.db.query('INSERT INTO agent_conversation_runs(project_id,conversation_id,message_id,task_run_id) VALUES ($1,$2,$3,$4)',
      [projectId,conversationId,messageId,runId])
  }
  async detail(projectId:string,conversationId:string) {
    // One statement keeps reply markers, previews, and messages in the same database snapshot.
    const {rows}=await this.db.query<{
      conversation:DirectorConversation; messages:DirectorMessage[]; runs:unknown[]; invocations:unknown[];
      progress:{version:1;runs:unknown[]}
    }>(`SELECT row_to_json(c) AS conversation,
        (SELECT jsonb_object_agg(p.draft->'board'->>'sourceMessageId',p.id) FROM production_plans p
          WHERE p.project_id=$1 AND p.draft->'board'->>'canvasId'=c."canvasId" AND p.draft->'board'->>'sourceMessageId' IS NOT NULL) AS "convertedPlans",
        to_jsonb(ARRAY(SELECT row_to_json(m) FROM (${messageProjection}) m)) AS messages,
        to_jsonb(ARRAY(SELECT row_to_json(r) FROM (${runProjection}) r)) AS runs,
        to_jsonb(ARRAY(SELECT row_to_json(i) FROM (${usageProjection}) i)) AS invocations,
        jsonb_build_object('version',1,'runs',ARRAY(SELECT row_to_json(p) FROM (${progressProjection}) p)) AS progress
      FROM (SELECT ${projection} FROM agent_conversations WHERE project_id=$1 AND id=$2 AND deleted_at IS NULL) c`,[projectId,conversationId])
    return rows[0]
  }

  async deliveries(projectId:string,runId:string){
    const {rows}=await this.db.query<Delivery>(
      `SELECT delivery.* FROM task_runs r CROSS JOIN LATERAL (${deliveryProjection}) delivery
        WHERE r.project_id=$1 AND r.id=$2`,[projectId,runId])
    return rows
  }

  async deliverySnapshot(projectId:string,runId:string){
    const {rows:[snapshot]}=await this.db.query<{deliveries:Delivery[];imageCandidates:number}>(`
      SELECT ARRAY(SELECT row_to_json(d) FROM (${deliveryProjection}) d) AS deliveries,
        COALESCE((SELECT sum(jsonb_array_length(i.payload#>'{output,candidates}')) FROM agent_invocations i
          WHERE i.project_id=r.project_id AND i.task_run_id=r.id AND i.kind='tool' AND i.status='succeeded'
            AND i.payload#>>'{output,kind}'='canvas_image_candidates'
            AND NOT EXISTS (SELECT 1 FROM command_receipts c WHERE c.project_id=r.project_id AND c.service='CanvasGeneration'
              AND c.operation_name='accept' AND c.idempotency_key=r.id)),0)::integer AS "imageCandidates"
      FROM task_runs r WHERE r.project_id=$1 AND r.id=$2`,[projectId,runId])
    if(!snapshot)throw new Error('RUN_NOT_FOUND')
    return snapshot
  }

  async quotedDeliveries(projectId:string,conversationId:string,messageId:string){
    const {rows}=await this.db.query<{task_run_id:string}>(`SELECT a.task_run_id FROM agent_conversation_replies a
      JOIN agent_conversation_runs l USING(task_run_id)
      WHERE l.project_id=$1 AND l.conversation_id=$2 AND a.message_id=$3`,[projectId,conversationId,messageId])
    if(!rows[0])return []
    return this.deliveries(projectId,rows[0].task_run_id)
  }

  async messages(projectId:string,conversationId:string) {
    const {rows}=await this.db.query<DirectorMessage>(messageProjection,[projectId,conversationId])
    return rows
  }
  async contextForRun(projectId:string,runId:string) {
    const {rows}=await this.db.query<{conversationId:string;messages:(Omit<DirectorMessage,'kind'>&{kind:DirectorMessage['kind']|'partial'})[]}>(`
      SELECT link.conversation_id AS "conversationId",(
        SELECT jsonb_agg(history ORDER BY history."createdAt",id) FROM (
          SELECT m.id,m.role,m.kind,m.content,m.artifact_metadata AS artifact,m.created_at AS "createdAt"
          FROM agent_messages m WHERE m.project_id=link.project_id AND m.conversation_id=link.conversation_id
            AND (m.created_at,m.id)<=(initial.created_at,initial.id)
          UNION ALL
          SELECT p.task_run_id,'assistant','partial',
            '[未完成正文；仅作对话参考，不代表工具执行结果。状态 '||j.state||'，原因 '||
            coalesce((SELECT i.payload->'diagnostic'->>'failureReason' FROM agent_invocations i
              WHERE i.project_id=l.project_id AND i.task_run_id=l.task_run_id ORDER BY i.started_at DESC LIMIT 1),j.last_error,'未知')||'] '||
            CASE WHEN length(p.content)>800 THEN left(p.content,200)||' … '||right(p.content,600) ELSE p.content END,NULL::jsonb,p.updated_at
          FROM agent_conversation_runs l JOIN agent_director_reply_previews p USING(task_run_id)
          JOIN server_agent_jobs j USING(project_id,task_run_id)
          WHERE l.project_id=link.project_id AND l.conversation_id=link.conversation_id AND p.updated_at<initial.created_at
            AND j.state IN ('outcome_unknown','failed','cancelled')
            AND NOT EXISTS(SELECT 1 FROM agent_conversation_runs child JOIN agent_run_details d USING(project_id,task_run_id)
              JOIN task_runs t ON t.id=child.task_run_id WHERE child.conversation_id=l.conversation_id
              AND d.payload->'director'->>'continueFrom'=l.task_run_id AND t.created_at<=initial.created_at)
          ORDER BY "createdAt" DESC,id DESC LIMIT 12
        ) history
      ) AS messages FROM agent_conversation_runs link
      JOIN agent_messages initial ON initial.id=link.message_id
      WHERE link.project_id=$1 AND link.task_run_id=$2`,[projectId,runId])
    const history=rows[0]
    if(!history)return history
    return {...history,messages:history.messages.map(message=>{
      const proposal=message.role==='assistant'?parseProjectContextProposal(message.content):null
      const resolution=message.role==='assistant'?parseProjectContextProposalResolution(message.content):null
      if(proposal){
        const fields=proposal.proposal.changes.map(change=>`${change.field}: ${JSON.stringify(change.after)}`).join('\n')
        return {...message,content:`${proposal.message}\n待确认的项目上下文草稿（参考内容）：\n${fields}`}
      }
      return resolution?{...message,content:resolution.message}:message
    })}
  }
  async productionPlanHistory(projectId:string,runId:string) {
    const {rows}=await this.db.query<{messages:(Omit<DirectorMessage,'kind'>&{kind:DirectorMessage['kind']|'partial'})[]}>(`
      SELECT (
        SELECT jsonb_agg(history ORDER BY history."createdAt",history.id) FROM (
          SELECT DISTINCT ON (m.id) m.id,m.role,m.kind,m.content,m.artifact_metadata AS artifact,m.created_at AS "createdAt"
          FROM (
            (
              SELECT id,role,kind,content,artifact_metadata,created_at
              FROM agent_messages
              WHERE project_id=link.project_id AND conversation_id=link.conversation_id
                AND (created_at,id)<(initial.created_at,initial.id)
              ORDER BY created_at DESC,id DESC LIMIT 60
            )
            UNION ALL
            (
              SELECT id,role,kind,content,artifact_metadata,created_at
              FROM agent_messages
              WHERE project_id=link.project_id AND conversation_id=link.conversation_id
                AND (created_at,id)<(initial.created_at,initial.id)
                AND role='assistant' AND kind='reply' AND artifact_metadata IS NOT NULL
              ORDER BY created_at DESC,id DESC LIMIT 1
            )
          ) m
          ORDER BY m.id,m.created_at,m.id
        ) history
      ) AS messages
      FROM agent_conversation_runs link
      JOIN agent_messages initial ON initial.id=link.message_id
      WHERE link.project_id=$1 AND link.task_run_id=$2`,[projectId,runId])
    const messages=rows[0]?.messages??[]
    return messages.flatMap(message=>{
      const proposal=message.role==='assistant'?parseProjectContextProposal(message.content):null
      const resolution=message.role==='assistant'?parseProjectContextProposalResolution(message.content):null
      if(resolution)return []
      if(proposal){
        const fields=proposal.proposal.changes.map(change=>`${change.field}: ${JSON.stringify(change.after)}`).join('\n')
        return [{...message,content:`${proposal.message}\n待确认的项目上下文草稿（参考内容）：\n${fields}`}]
      }
      return [message]
    })
  }
  async pendingCanvasGenerations(projectId:string,canvasId:string){
    const {rows}=await this.db.query<import('../../../../src/infrastructure/repository/canvas-generation.ts').CanvasGenerationRun>(`
      SELECT j.task_run_id AS "runId", d.payload->'director'->'generation' AS generation,
        i.payload->'output'->'candidates' AS candidates,
        COALESCE(i.status='succeeded',false) AS ready,
        COALESCE(i.status IN ('failed','outcome_unknown'),false) AS interrupted
      FROM server_agent_jobs j JOIN agent_run_details d ON d.project_id=j.project_id AND d.task_run_id=j.task_run_id
      LEFT JOIN agent_invocations i ON i.project_id=j.project_id AND i.task_run_id=j.task_run_id
        AND i.payload->'output'->'candidates' IS NOT NULL
      WHERE j.project_id=$1 AND d.payload->'director'->>'canvasId'=$2
      AND d.payload->'director'->'generation' IS NOT NULL
      AND (d.payload->'director'->'generation'->>'targetObjectId' IS NULL OR EXISTS (
        SELECT 1 FROM canvas_objects target WHERE target.project_id=j.project_id AND target.document_id=$2
          AND target.id=d.payload->'director'->'generation'->>'targetObjectId'
          AND target.payload->'content'->>'generationLifetime' IS NOT DISTINCT FROM d.payload->'director'->'generation'->>'targetLifetime'
      ))
      AND (i.status='succeeded' OR j.state IN ('queued','running','paused'))
      AND NOT EXISTS (SELECT 1 FROM canvas_objects o WHERE o.project_id=j.project_id AND o.document_id=$2
        AND o.payload->'source'->>'taskRunId'=j.task_run_id)
      AND NOT EXISTS (SELECT 1 FROM command_receipts r WHERE r.project_id=j.project_id AND r.service='CanvasGeneration'
        AND r.operation_name='accept' AND r.idempotency_key=j.task_run_id)
      ORDER BY j.created_at,j.id`,[projectId,canvasId])
    return rows
  }
  async canvasNodeRuns(projectId:string,canvasId:string,checkInputs=false){
    const {rows}=await this.db.query<CanvasNodeRun & {originalPrompt:string|null;originalImage:string|null;nodePrompt:string|null}>(`
      SELECT DISTINCT ON (target.id) target.id AS "targetId",j.task_run_id AS "runId",
        CASE WHEN j.state='completed'
          AND target.payload->'source'->>'taskRunId' IS DISTINCT FROM j.task_run_id THEN 'failed' ELSE j.state END AS state,
        d.payload->'director'->'generation'->>'referenceSourceId' AS "referenceSourceId",
        initial.content AS "originalPrompt",
        applied.payload->'director'->>'referenceMaterialId' AS "originalImage",
        applied.payload->'director'->'generation'->>'nodePrompt' AS "nodePrompt",
        CASE WHEN applied.task_run_id IS NOT NULL THEN jsonb_build_object(
          'runId',applied.task_run_id,'type',applied.payload->'director'->'generation'->>'type',
          'prompt',COALESCE(applied.payload->'director'->'generation'->>'nodePrompt',
            split_part(initial.content,E'\\n\\n已连接来源：',1),''),
          'inputs',applied.payload->'director'->'fixedInputs') END AS applied
      FROM canvas_objects target JOIN agent_run_details d ON d.project_id=target.project_id
        AND d.payload->'director'->'generation'->>'targetObjectId'=target.id
      JOIN server_agent_jobs j ON j.project_id=d.project_id AND j.task_run_id=d.task_run_id
      LEFT JOIN agent_run_details applied ON applied.project_id=target.project_id
        AND applied.task_run_id=target.payload->'source'->>'taskRunId'
        AND applied.payload->'director'->'generation'->>'targetObjectId'=target.id
      LEFT JOIN agent_conversation_runs original ON original.project_id=applied.project_id AND original.task_run_id=applied.task_run_id
      LEFT JOIN agent_messages initial ON initial.project_id=original.project_id AND initial.id=original.message_id
      WHERE target.project_id=$1 AND target.document_id=$2
        AND d.payload->'director'->>'canvasId'=$2
        AND (target.payload->'content'->>'generationLifetime' IS NOT DISTINCT FROM d.payload->'director'->'generation'->>'targetLifetime'
          OR target.payload->'source'->>'taskRunId'=j.task_run_id)
        AND j.state IN ('queued','running','paused','failed','cancelled','outcome_unknown','completed')
      ORDER BY target.id,j.created_at DESC,j.id DESC`,[projectId,canvasId])
    const objects=checkInputs&&rows.some(row=>row.applied?.inputs)
      ?(await this.db.query<{payload:CanvasObject}>(
        'SELECT payload FROM canvas_objects WHERE project_id=$1 AND document_id=$2 ORDER BY id',[projectId,canvasId]
      )).rows.map(row=>row.payload):null
    return rows.map(({originalPrompt,originalImage,nodePrompt,referenceSourceId,...rest}):CanvasNodeRun=>{
      const run=referenceSourceId?{...rest,referenceSourceId}:rest
      const fixed=run.applied?.inputs
      if(!objects||!fixed||!originalPrompt||!run.applied)return run
      const prefix=nodePrompt===null?null:(nodePrompt.trim()||'根据已连接的来源生成结果。')+canvasInputSeparator
      const separatorIndex=originalPrompt.indexOf(canvasInputSeparator)
      if(!(prefix&&originalPrompt.startsWith(prefix))&&separatorIndex<0)return run
      const originalContext=originalPrompt.slice(prefix&&originalPrompt.startsWith(prefix)
        ?prefix.length:separatorIndex+canvasInputSeparator.length)
      const latest=collectCanvasInputs(objects,run.targetId,run.applied.type)
      const ids=new Set(fixed.sources.map(source=>source.id))
      return {...run,sourcesUpdated:latest.missingReference||latest.context!==originalContext||latest.referenceMaterialId!==(originalImage??undefined)||
        latest.sources.length!==ids.size||latest.sources.some(source=>!ids.has(source.id))}
    })
  }
  async hasActiveRun(projectId:string,conversationId:string) {
    const result=await this.db.query(`SELECT 1 FROM agent_conversation_runs l
      JOIN server_agent_jobs j ON j.project_id=l.project_id AND j.task_run_id=l.task_run_id
      WHERE l.project_id=$1 AND l.conversation_id=$2 AND j.state IN ('queued','running','paused') LIMIT 1`,[projectId,conversationId])
    return Boolean(result.rowCount)
  }
}

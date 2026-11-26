import { recoveryForRun } from './recovery-policy.ts'
import type { PoolClient } from 'pg'
import type { TraceDetail, TraceNode, TracePage, TraceResource, TraceRow } from '../../../../src/agent/trace-contract.ts'
import { serverToolSchemas } from './server-tool-contract.ts'

type Db = Pick<PoolClient, 'query'>
type Json = Record<string, unknown>
const object = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {}
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : []
const idPattern = /^[a-z0-9][a-z0-9_-]{0,95}$/i
export const safeTraceId = (value: unknown) => typeof value === 'string' && idPattern.test(value) ? value : null
const date = (value: unknown) => {
  const ms = value instanceof Date ? value.getTime() : typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) ? Date.parse(value) : NaN
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}
const integer = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000_000 ? value : undefined
const entry = (value: unknown, allowed: readonly string[]) => typeof value === 'string' && allowed.includes(value) ? value : undefined
const models = /^(?:gpt-(?:image-)?[0-9]+(?:\.[0-9]+)?(?:-(?:mini|nano|pro|sol|terra|astra|luna|[0-9]{4}-[0-9]{2}-[0-9]{2})){0,2}|o[1-9](?:-mini|-pro)?)$/
const model = (value: unknown) => typeof value === 'string' && models.test(value) ? value : undefined
const runStates = ['pending','running','paused','succeeded','failed','cancelled']
const planStates = ['draft','awaiting_confirmation','confirmed','cancelled']
const jobStates = ['queued','running','paused','completed','failed','cancelled','outcome_unknown']
const invocationStates = ['pending','succeeded','failed','outcome_unknown']
const modelNames = ['director.plan','director.reply','director.content','agent.next_step','image.generate','plan.mock','plan.structured']
const jobEvents = [...jobStates,'claimed','requeued','resume','pause','cancel']
const errors = ['rejected','not_configured','invalid_request','MODEL_INVALID_RESPONSE','NEXT_STEP_INVALID','timeout','unavailable','rate_limited','invalid_response','disabled','overloaded','unauthorized','http_error','Error','StorageError','PersistenceError','MODEL_OUTCOME_UNKNOWN','CONTROL_REQUESTED','NOT_FOUND','VALIDATION','CONFLICT','FORBIDDEN','SESSION_REVOKED','STORAGE_UNAVAILABLE','MODEL_NOT_CONFIGURED','PLAN_VALIDATION_FAILED','DIRECTOR_INTENT_INVALID','DIRECTOR_RESPONSE_INVALID','DIRECTOR_TOOL_NOT_ALLOWED','DIRECTOR_CANVAS_OUTPUT_REQUIRED','DIRECTOR_CONTEXT_UPDATE_INVALID','DIRECTOR_CONTEXT_PROPOSAL_INVALID','DIRECTOR_REPLY_INVALID','DIRECTOR_BODY_LIMIT','DIRECTOR_CONTROL_BRIEF_LIMIT','DIRECTOR_DELIVERY_CONFLICT']
const planModes = ['reply','clarify','execute']
const tool = (value: unknown) => typeof value === 'string' && Object.hasOwn(serverToolSchemas,value) ? value : undefined

type Selection = {
  project_id: string; actor_id: string | null; task_id: string; run_id: string | null; created_at: Date; task_at: Date; cursor_at: string
  started_at: string | null; completed_at: Date | null; run_status: string | null
  plan_status: string | null; conversation_id: string | null; director: boolean
  runtime_mode: string | null; job_status: string | null; job_id: string | null
  tool_calls: number; model_calls: number; recorded: number; total: string | null; models: string[] | null
}
function summary(row: Selection): TraceRow {
  const start = date(row.started_at), end = date(row.completed_at)
  return {
    taskId: row.task_id, runId: row.run_id, kind: row.director ? 'director' : 'task',
    title: row.director ? 'Director 回合' : row.run_id ? '正式任务' : '正式任务规划',
    createdAt: row.created_at.toISOString(),
    durationMs: start && end && end >= start ? Date.parse(end) - Date.parse(start) : null,
    runStatus: entry(row.run_status,runStates) ?? null, jobStatus: entry(row.job_status,jobStates) ?? null,
    planStatus: entry(row.plan_status,planStates) ?? null, models: (row.models ?? []).flatMap(value => model(value) ?? []).slice(0,16),
    toolCalls: row.tool_calls,
    usage: { knownTotal: row.total === null ? null : Number(row.total), recorded: row.recorded, modelCalls: row.model_calls },
    runtimeMode: entry(row.runtime_mode,['mock','tokenbox']) as TraceRow['runtimeMode'] ?? null,
    billing: 'unreconciled',
  }
}

const selection = `
  WITH candidates AS (
    SELECT t.project_id,t.id AS task_id,r.id AS run_id,coalesce(r.created_at,t.created_at) AS created_at,t.created_at AS task_at,
      r.status AS run_status,r.completed_at,r.payload->>'startedAt' AS started_at,
      coalesce(r.plan_snapshot->>'status',p.status) AS plan_status,
      coalesce(rd.payload->>'runtimeMode',p.runtime_mode) AS runtime_mode,
      c.conversation_id,j.actor_id AS job_actor_id,coalesce(r.plan_snapshot #>> '{executionAuthorization,kind}'='director_message',false)
        OR c.conversation_id IS NOT NULL AS director,j.id AS job_id,j.state AS job_status
    FROM tasks t LEFT JOIN task_runs r ON r.project_id=t.project_id AND r.task_id=t.id
    LEFT JOIN agent_run_details rd ON rd.project_id=r.project_id AND rd.task_id=t.id AND rd.task_run_id=r.id
    LEFT JOIN LATERAL (
      SELECT ap.payload->>'status' AS status,d.payload->>'runtimeMode' AS runtime_mode FROM agent_plans ap
      LEFT JOIN agent_plan_details d ON d.project_id=ap.project_id AND d.task_id=ap.task_id AND d.plan_revision=ap.revision
      WHERE ap.project_id=t.project_id AND ap.task_id=t.id ORDER BY ap.revision DESC,ap.id LIMIT 1
    ) p ON r.id IS NULL
    LEFT JOIN agent_conversation_runs c ON c.project_id=r.project_id AND c.task_run_id=r.id
    LEFT JOIN LATERAL (
      SELECT id,state,actor_id FROM server_agent_jobs WHERE project_id=r.project_id AND task_id=t.id AND task_run_id=r.id
      ORDER BY created_at DESC,id DESC LIMIT 1
    ) j ON true
    WHERE ($1::text IS NULL OR t.project_id=$1)
  ), page AS MATERIALIZED (
    SELECT *,coalesce(run_id,task_id) AS sort_id FROM candidates x
    WHERE ($2::text IS NULL OR task_id=$2 OR run_id=$2)
      AND ($3::text IS NULL OR $3 IN (run_status,job_status,plan_status) OR EXISTS (
        SELECT 1 FROM agent_invocations i WHERE i.project_id=x.project_id AND i.task_id=x.task_id
          AND i.task_run_id IS NOT DISTINCT FROM x.run_id AND i.status=$3))
      AND ($4::timestamptz IS NULL OR created_at >= $4) AND ($5::timestamptz IS NULL OR created_at < $5)
      AND ($6::timestamptz IS NULL OR (created_at,coalesce(run_id,task_id),task_id)<($6,$7,$8))
      AND ($10::text IS NULL OR run_id=$10) AND ($11::text IS NULL OR task_id=$11)
    ORDER BY created_at DESC,sort_id DESC,task_id DESC LIMIT $9
  ), invocation_usage AS (
    SELECT i.project_id,i.task_id,i.task_run_id,i.kind,i.model,
      CASE WHEN i.kind='model' AND jsonb_typeof(i.usage->'totalTokens')='number'
        AND i.usage->>'totalTokens' ~ '^[0-9]{1,9}$' THEN (i.usage->>'totalTokens')::bigint END AS tokens
    FROM agent_invocations i JOIN page p ON p.project_id=i.project_id AND p.task_id=i.task_id
      AND p.run_id IS NOT DISTINCT FROM i.task_run_id
  ), usage_totals AS (
    SELECT project_id,task_id,task_run_id,count(*) FILTER (WHERE kind='tool')::int AS tool_calls,
      count(*) FILTER (WHERE kind='model')::int AS model_calls,count(tokens)::int AS recorded,sum(tokens) AS total,
      (array_agg(DISTINCT model ORDER BY model) FILTER (WHERE kind='model' AND length(model)<=64))[1:16] AS models
    FROM invocation_usage GROUP BY project_id,task_id,task_run_id
  )
  SELECT p.*,CASE WHEN $12::boolean THEN coalesce(p.job_actor_id,(
    SELECT e.actor_id FROM security_audit_events e WHERE e.project_id=p.project_id AND e.resource_id=p.task_id
      AND e.action='post.agent-task' AND e.resource_type='task' AND e.result='success'
    ORDER BY e.occurred_at,e.id LIMIT 1
  )) ELSE NULL END AS actor_id,to_char(p.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at,coalesce(a.tool_calls,0) AS tool_calls,
    coalesce(a.model_calls,0) AS model_calls,coalesce(a.recorded,0) AS recorded,a.total,a.models
  FROM page p LEFT JOIN usage_totals a ON a.project_id=p.project_id AND a.task_id=p.task_id AND a.task_run_id IS NOT DISTINCT FROM p.run_id
  ORDER BY p.created_at DESC,p.sort_id DESC,p.task_id DESC
`

export function traceFilters(params: URLSearchParams) {
  const allowed = new Set(['status','id','from','until','cursor','limit'])
  for (const key of params.keys()) {
    if (!allowed.delete(key)) return null
  }
  const status = params.get('status'), rawId = params.get('id')
  const from = params.get('from'), until = params.get('until'), cursor = params.get('cursor'), rawLimit = params.get('limit')
  const limit = rawLimit === null ? 25 : Number(rawLimit)
  const validDate = (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z)?$/.test(value) || value.startsWith('0000')) return false
    const parsed = date(value.length === 10 ? value + 'T00:00:00Z' : value)
    return parsed !== null && parsed.startsWith(value.slice(0,10)) && (value.length === 10 || parsed.slice(0,19) === value.slice(0,19))
  }
  if ((rawId !== null && !safeTraceId(rawId)) || (status !== null && !entry(status,[...runStates,...jobStates,...planStates,...invocationStates]))
    || (from !== null && !validDate(from)) || (until !== null && !validDate(until))
    || (from && until && Date.parse(from)>=Date.parse(until))
    || (rawLimit !== null && !/^[1-9][0-9]?$/.test(rawLimit)) || !Number.isInteger(limit) || limit < 1 || limit > 50) return null
  let position: (string | null)[] = [null,null,null]
  if (cursor !== null) {
    if (!/^[a-z0-9_-]{1,400}$/i.test(cursor)) return null
    const parts = Buffer.from(cursor,'base64url').toString().split('|')
    if (parts.length !== 3 || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(parts[0]!)
        || !validDate(parts[0]!) || !safeTraceId(parts[1]) || !safeTraceId(parts[2])) return null
    position = parts
  }
  return { rawId,status,from,until,position,limit }
}

type TraceFilters = NonNullable<ReturnType<typeof traceFilters>>

async function tracePage(db: Db, projectId: string | null, filters: TraceFilters, global: boolean) {
  const {rawId,status,from,until,position,limit} = filters
  const {rows} = await db.query<Selection>(selection,[projectId,rawId,status,from,until,...position,limit+1,null,null,global])
  const page = rows.slice(0,limit), last = page.at(-1)
  const nextCursor = rows.length > limit && last
    ? Buffer.from([last.cursor_at,last.run_id??last.task_id,last.task_id].join('|')).toString('base64url') : null
  return {page,nextCursor}
}

export async function listTraces(db: Db, projectId: string, filters: TraceFilters): Promise<TracePage> {
  const {page,nextCursor} = await tracePage(db,projectId,filters,false)
  return {rows:page.map(summary),nextCursor}
}

export async function listGlobalTraces(db: Db, projectId: string | null, filters: TraceFilters) {
  const {page,nextCursor} = await tracePage(db,projectId,filters,true)
  return {rows:page.map(row=>({...summary(row),projectId:row.project_id,actorId:safeTraceId(row.actor_id),startedAt:date(row.started_at)})),nextCursor}
}

type Evidence = {
  plan_id: string | null; plan_revision: number | null; plan_at: Date | null
  confirmed_at: string | null; confirmed_revision: number | null
  message_id: string | null; message_at: Date | null; reply_written: boolean
  steps: unknown; plan_steps: unknown; run_error: string | null
}
type Invocation = {
  id: string; kind: string; status: string; started_at: Date; completed_at: Date | null; model: string | null
  name: string; parameters: unknown; step_index: unknown; image_count: unknown; result_kind: unknown; mode: unknown
  error_code: unknown; total_tokens: unknown; candidates: unknown; asset_id: unknown; version_id: unknown
  document_id: unknown; object_id: unknown; image_tool: unknown; result_type: unknown; selected_step: unknown
}

export async function readTrace(db: Db, projectId: string, kind: 'runs' | 'tasks', traceId: string, materialAccess: boolean, includeResources = true): Promise<TraceDetail | null> {
  if (!safeTraceId(traceId)) return null
  const result = await db.query<Selection>(selection,[projectId,null,null,null,null,null,null,null,1,kind==='runs'?traceId:null,kind==='tasks'?traceId:null,false])
  const row = result.rows[0]
  if (!row || (kind==='tasks' && row.task_id!==traceId)) return null
  const scope = [projectId,row.task_id,row.run_id]
  const evidence = (await db.query<Evidence>(`
    SELECT p.id AS plan_id,coalesce(d.plan_revision,CASE WHEN rd.payload #>> '{planDetail,planRevision}' ~ '^[0-9]{1,9}$' THEN (rd.payload #>> '{planDetail,planRevision}')::int END,p.revision) AS plan_revision,
      coalesce(rd.payload #>> '{planDetail,createdAt}',d.payload->>'createdAt',to_char(p.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) AS plan_at,
      r.plan_snapshot #>> '{confirmation,at}' AS confirmed_at,CASE WHEN r.plan_snapshot->>'revision' ~ '^[0-9]{1,9}$' THEN (r.plan_snapshot->>'revision')::int-1 END AS confirmed_revision,
      m.id AS message_id,m.created_at AS message_at, reply.task_run_id IS NOT NULL AS reply_written,
      r.payload->'steps' AS steps,coalesce(rd.payload #> '{planDetail,steps}',d.payload->'steps') AS plan_steps,
      r.payload->>'error' AS run_error
    FROM tasks t LEFT JOIN task_runs r ON r.project_id=t.project_id AND r.task_id=t.id AND r.id=$3
    LEFT JOIN agent_run_details rd ON rd.project_id=r.project_id AND rd.task_id=t.id AND rd.task_run_id=r.id
    LEFT JOIN LATERAL (
      SELECT id,revision,created_at FROM agent_plans WHERE project_id=t.project_id AND task_id=t.id
       AND (r.id IS NULL OR id=r.plan_snapshot->>'id') ORDER BY revision DESC,id LIMIT 1
    ) p ON true
    LEFT JOIN agent_plan_details d ON d.project_id=t.project_id AND d.task_id=t.id
      AND d.plan_revision=CASE WHEN r.id IS NULL THEN p.revision
        WHEN r.plan_snapshot #>> '{confirmation,at}' IS NOT NULL THEN
          CASE WHEN r.plan_snapshot->>'revision' ~ '^[0-9]{1,9}$' THEN (r.plan_snapshot->>'revision')::int-1 END END
    LEFT JOIN agent_conversation_runs c ON c.project_id=r.project_id AND c.task_run_id=r.id
    LEFT JOIN agent_messages m ON m.project_id=c.project_id AND m.conversation_id=c.conversation_id AND m.id=c.message_id AND m.role='user'
    LEFT JOIN agent_conversation_replies reply ON reply.task_run_id=c.task_run_id
    WHERE t.project_id=$1 AND t.id=$2
  `,scope)).rows[0]
  if (!evidence) return null
  const invocations = (await db.query<Invocation>(`
    SELECT id,kind,status,started_at,completed_at,model,payload->>'name' AS name,payload #> '{input,stepIndex}' AS step_index,
      ARRAY(SELECT key FROM jsonb_object_keys(CASE WHEN jsonb_typeof(payload #> '{input,parameters}')='object'
        THEN payload #> '{input,parameters}' ELSE '{}'::jsonb END) AS key WHERE length(key)<=64 LIMIT 64) AS parameters,payload #> '{input,imageCount}' AS image_count,payload #>> '{input,tool}' AS image_tool,
      coalesce(payload->>'errorCode',payload->>'error') AS error_code,usage->'totalTokens' AS total_tokens,
      payload #>> '{output,mode}' AS mode,payload #>> '{output,kind}' AS result_kind,jsonb_typeof(payload->'output') AS result_type,
      payload #> '{output,nextStepIndex}' AS selected_step,
      ARRAY(SELECT jsonb_build_object('materialId',value->>'materialId','slotIndex',value->'slotIndex')
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(payload #> '{output,candidates}')='array'
          THEN payload #> '{output,candidates}' ELSE '[]'::jsonb END) LIMIT 16) AS candidates,
      payload #>> '{output,assetId}' AS asset_id,payload #>> '{output,versionId}' AS version_id,
      payload #>> '{output,documentId}' AS document_id,payload #>> '{output,id}' AS object_id
    FROM agent_invocations WHERE project_id=$1 AND task_id=$2
      AND (task_run_id IS NOT DISTINCT FROM $3 OR ($3 IS NOT NULL AND NOT $4 AND task_run_id IS NULL AND payload->>'name' IN ('plan.mock','plan.structured')))
    ORDER BY started_at,id LIMIT 201
  `,[...scope,row.director])).rows
  const events = row.job_id ? (await db.query<{ id: string; event_type: string; occurred_at: Date }>(`
    SELECT e.id,e.event_type,e.occurred_at FROM server_agent_job_events e
    JOIN server_agent_jobs j ON j.project_id=e.project_id AND j.id=e.job_id
    WHERE j.project_id=$1 AND j.task_id=$2 AND j.task_run_id=$3 AND j.id=$4
    ORDER BY e.occurred_at,e.id LIMIT 201
  `,[...scope,row.job_id])).rows : []
  const nodes: TraceNode[] = []
  nodes.push({id:evidence.message_id??row.task_id,phase:'input',at:date(evidence.message_at??row.task_at),
    name:row.director?'director_message':'task_intent',...(row.director&&!evidence.message_id?{association:'unconfirmed'}:{})})
  if (row.director && evidence.message_id) nodes.push({id:`auth-${evidence.message_id}`,phase:'authorization',at:date(evidence.message_at),name:'director_message'})
  const planSteps = array(evidence.plan_steps).slice(0,32).map(object)
  const planAt = date(evidence.plan_at) ?? (!row.director && evidence.plan_id ? date(row.task_at) : null)
  if (planAt && (!row.director || array(evidence.plan_steps).length>0)) nodes.push({
    id:`plan-${row.run_id??row.task_id}`,phase:'plan',at:planAt,revision:integer(evidence.plan_revision),planTools:planSteps.map(step=>tool(step.tool)??null),
    ...(row.plan_status?{status:entry(row.plan_status,planStates)}:{}),
  })
  const confirmedAt = date(evidence.confirmed_at)
  if (!row.director && confirmedAt) nodes.push({id:`auth-${row.run_id}`,phase:'authorization',at:confirmedAt,name:'plan_confirmation',
    revision:integer(evidence.confirmed_revision)})
  const steps = array(evidence.steps).slice(0,32).map(object)
  const calls = invocations.slice(0,200)
  const stepFor = (call: Invocation) => {
    const index = integer(call.step_index)
    if (index === undefined) return undefined
    const step = steps[index]
    if (!step || step.sequence !== index+1 || !safeTraceId(step.id)) return undefined
    const expected = tool(planSteps[index]?.tool)
    return expected && expected === (call.kind==='tool'?call.name:call.image_tool) ? String(step.id) : undefined
  }
  const references: {node:TraceNode;kind:TraceResource['kind'];id:string;parent?:string;slot?:number}[] = []
  for (const call of calls) {
    const isTool = call.kind==='tool'
    const name = isTool ? tool(call.name) : entry(call.name,modelNames)
    const selectionIndex = integer(call.selected_step)
    const selectedId = name==='agent.next_step' && call.status==='succeeded' && selectionIndex!==undefined
      && steps[selectionIndex]?.sequence===selectionIndex+1 ? safeTraceId(steps[selectionIndex]?.id) : null
    const stepId = isTool || name==='image.generate' ? stepFor(call) : selectedId??undefined
    const relatedTool = name==='image.generate' && stepId ? calls.filter(other=>other.kind==='tool'&&stepFor(other)===stepId) : []
    const tokens = integer(call.total_tokens)
    const knownTokens = tokens!==undefined && tokens<1_000_000_000 ? tokens : undefined
    const node: TraceNode = {
      id:call.id,phase:isTool?'tool':(name==='director.reply'||name==='director.content')?'reply':'decision',at:date(call.started_at),completedAt:date(call.completed_at),
      status:entry(call.status,invocationStates),name,model:model(call.model),errorCode:entry(call.error_code,errors),stepId,
      ...((isTool&&!stepId || name==='image.generate'&&relatedTool.length!==1)?{association:'unconfirmed'}:{}),
      ...(relatedTool.length===1?{parentId:relatedTool[0]!.id}:{}),
      ...(!isTool?{usage:{knownTotal:knownTokens??null,recorded:knownTokens===undefined?0:1,modelCalls:1}}:{}),
    }
    if (isTool && name) node.parameters = Object.keys(object(serverToolSchemas[name as keyof typeof serverToolSchemas].properties)).filter(key=>array(call.parameters).includes(key))
    if (name==='director.plan' && call.status==='succeeded') {
      const mode = entry(call.mode,planModes)
      if(mode) node.name = `director.plan.${mode}`
    }
    if (name==='image.generate') node.imageCount=integer(call.image_count)
    nodes.push(node)
    if (!isTool) continue
    const resultKind = entry(call.result_kind,['canvas_object','asset_version','material_reference','canvas_image_candidates'])
    const candidates = array(call.candidates).slice(0,16).map(object)
    const output: TraceNode = {id:`result-${call.id}`,phase:'result',at:date(call.completed_at),name:resultKind??(candidates.length?'canvas_image_candidates':undefined),...(includeResources?{resources:[]}:{}),parentId:call.id}
    output.resultType = entry(call.result_type,['object','array','string','number','boolean'])
    if (resultKind || candidates.length || call.status==='succeeded'&&output.resultType) nodes.push(output)
    if (!includeResources) continue
    const reference = (kind:TraceResource['kind'],value:unknown,parent?:unknown,slot?:number) => {
      const id=safeTraceId(value), parentId=safeTraceId(parent)
      if (id && (kind==='material'||parentId)) references.push({node:output,kind,id,parent:parentId??undefined,slot})
      else output.resources!.push({kind,slot,href:null})
    }
    if (call.status==='succeeded' && resultKind==='canvas_object') reference('canvas_object',call.object_id,call.document_id)
    if (call.status==='succeeded' && (resultKind==='asset_version'||resultKind==='material_reference')) reference('asset_version',call.version_id,call.asset_id)
    for (const candidate of candidates) reference('material',candidate.materialId,undefined,integer(candidate.slotIndex))
  }
  for (const [index, step] of steps.entries()) {
    const id = safeTraceId(step.id)
    if (!id) continue
    nodes.push({id,phase:'step',at:null,status:entry(step.status,runStates),name:tool(planSteps[index]?.tool),
      errorCode:entry(step.error,errors)})
  }
  for (const event of events.slice(0,200)) {
    const name = entry(event.event_type,jobEvents)
    if (name) nodes.push({id:event.id,phase:'job',at:date(event.occurred_at),name,status:entry(name,jobStates),jobId:row.job_id??undefined})
  }
  if (evidence.reply_written) nodes.push({id:`reply-${row.run_id}`,phase:'reply',at:null,status:'succeeded',name:'reply_committed'})
  if (row.run_status==='failed' && !nodes.some(node=>node.status==='failed')) {
    nodes.push({id:`run-result-${row.run_id}`,phase:'result',at:date(row.completed_at),status:'failed',errorCode:entry(evidence.run_error,errors)})
  }
  if (references.length) await resolveReferences(db,projectId,references,materialAccess)
  for (const node of nodes) node.resources?.sort((a,b)=>(a.slot??Infinity)-(b.slot??Infinity))
  nodes.sort((a,b)=>(a.at??'\uffff').localeCompare(b.at??'\uffff'))
  const recovery=row.run_id?await recoveryForRun(db,projectId,row.run_id):undefined
  const diagnostics=row.run_id?(await db.query(`
    SELECT id, payload->'diagnostic' || jsonb_strip_nulls(jsonb_build_object(
      'providerRequestId',left(payload->>'requestId',160),
      'continueFrom',left(payload->'input'->>'continueFrom',160),
      'errorCode',left(coalesce(payload->>'errorCode',payload->>'error'),80),
      'elapsedMs',round(extract(epoch FROM (completed_at-started_at))*1000),
      'totalTokens',usage->'totalTokens'
    )) AS evidence FROM agent_invocations
    WHERE project_id=$1 AND task_run_id=$2 AND payload ? 'diagnostic'`,[projectId,row.run_id])).rows:undefined
  const {rows:[incident]}=row.job_id?await db.query<{
    reason:string;attempt:number;at:string
  }>(`SELECT rr.reason,j.attempts AS attempt, to_char(rr.occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at
    FROM server_agent_recovery_records rr JOIN server_agent_jobs j ON j.id=rr.job_id AND j.project_id=rr.project_id
    WHERE rr.project_id=$1 AND rr.job_id=$2 ORDER BY rr.occurred_at DESC,rr.id DESC LIMIT 1`,[projectId,row.job_id]):{rows:[]}
  const workflowNodes=row.run_id?(await db.query(`
    SELECT w.id AS "executionId", n.node_id AS "nodeId", n.status,
      CASE WHEN n.payload->>'error' IN ('definitive','retryable','outcome_unknown','cancelled','dependency_failed',
        'dispatch_limit','model_calls_disabled','model_concurrency_limit','blocked_by_recovery','provider_rejected',
        'prompt_too_long','input_validation','output_validation','executor_unavailable','authorization','graph_contract','transient')
        THEN n.payload->>'error' END AS reason,
      (SELECT count(*)::int FROM workflow_output_slots o WHERE o.project_id=n.project_id AND o.execution_id=n.execution_id AND o.node_run_id=n.id) AS "outputCount"
    FROM task_runs r JOIN workflow_executions w ON w.project_id=r.project_id
      AND (w.task_run_id=r.id OR (r.payload->'workflowExecutionIds') ? w.id)
    JOIN workflow_node_runs n ON n.project_id=w.project_id AND n.execution_id=w.id
    WHERE r.project_id=$1 AND r.id=$2 ORDER BY w.created_at,w.id,n.node_id LIMIT 200`,[projectId,row.run_id])).rows:undefined
  return {projectId,conversationId:includeResources?row.conversation_id:null,execution:summary(row),nodes,recovery,diagnostics,incident,workflowNodes,truncated:invocations.length>200||events.length>200}
}

async function resolveReferences(db: Db, projectId: string, references: {node:TraceNode;kind:TraceResource['kind'];id:string;parent?:string;slot?:number}[], materialAccess: boolean) {
  const input=references.map(({kind,id,parent})=>({kind,id,parent}))
  const {rows} = await db.query<{ordinal:number;available:boolean}>(`
    SELECT ordinality::int AS ordinal, CASE x.kind
      WHEN 'canvas_object' THEN EXISTS (SELECT 1 FROM canvas_objects o WHERE o.project_id=$1 AND o.document_id=x.parent AND o.id=x.id)
      WHEN 'asset_version' THEN EXISTS (SELECT 1 FROM asset_versions v JOIN assets a ON a.project_id=v.project_id AND a.id=v.asset_id
        WHERE v.project_id=$1 AND v.id=x.id AND v.asset_id=x.parent AND a.deleted_at IS NULL)
      WHEN 'material' THEN $3 AND EXISTS (SELECT 1 FROM material_metadata m WHERE m.project_id=$1 AND m.material_id=x.id
        AND m.storage_key IS NOT NULL AND m.payload->>'storageState' IN ('verified','referenced'))
      ELSE false END AS available
    FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS j(value,ordinality)
    CROSS JOIN LATERAL jsonb_to_record(j.value) AS x(kind text,id text,parent text)
  `,[projectId,JSON.stringify(input),materialAccess])
  for (const {ordinal,available} of rows) {
    const ref=references[ordinal-1]!
    let href: string | null=null
    if (available) {
      const project=encodeURIComponent(projectId)
      if (ref.kind==='canvas_object') href=`/?view=canvas&project=${project}&canvas=${ref.parent}`
      if (ref.kind==='asset_version') href=`/?assetProject=${project}&asset=${ref.parent}&assetVersion=${ref.id}`
      if (ref.kind==='material') href=`/?view=assets&project=${project}#material-${ref.id}`
    }
    ref.node.resources!.push({kind:ref.kind,slot:ref.slot,href})
  }
}

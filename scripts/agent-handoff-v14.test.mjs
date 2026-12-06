import test from 'node:test'
import assert from 'node:assert/strict'
import { validateHandoffRequest, validateHandoffResult, projectTrace } from '../server/src/modules/agent-runtime/handoff-protocol.ts'
import { evaluateReviewVerdict } from '../server/src/modules/agent-runtime/verdict-evaluator.ts'
import { applyServerDeterministicPatch } from '../server/src/modules/agent-runtime/patch-applier.ts'
import { createPostgresPool, migratePostgres, withTransaction } from '../server/src/persistence/postgres.ts'
import { deriveHandoffRun } from '../server/src/modules/agent-runtime/handoff-protocol.ts'
import { randomUUID } from 'node:crypto'

const request = (overrides = {}) => ({ kind:'handoff_request', project_id:'p', task_id:'t', parent_run_id:'r1', root_run_id:'r1', handoff_id:'h1', parent_handoff_id:null, snapshot_id:'s1', from_role:'warrior', to_role:'qa_reviewer', intent:'review', genre_pack_id:'default', genre_pack_version:'v1', target_artifact:'artifact', resolved_target_payload:{entities:{item:{count:12}}}, acceptance_ruleset:[{kind:'number_range',entity_id:'item',field:'count',min:0,max:10}], idempotency_key:'dispatch-1', ...overrides })

test('1 warrior → QA → patch → warrior trace is projected', () => {
  const r = validateHandoffRequest(request())
  assert.deepEqual(projectTrace(r), {root_run_id:'r1',parent_run_id:'r1',handoff_id:'h1',parent_handoff_id:null,snapshot_id:'s1'})
})
test('2 QA deterministic verdict uses no model and emits passed-only result shape', () => {
  const verdict = evaluateReviewVerdict(validateHandoffRequest(request()))
  assert.equal(verdict.passed, true)
  assert.equal('score' in verdict, false)
})
test('3 numeric violation produces exact clamp patch', () => {
  const verdict = evaluateReviewVerdict({ target_artifact:'a', resolved_target_payload:{entities:{item:{count:12}}}, acceptance_ruleset:[{kind:'number_range',entity_id:'item',field:'count',min:0,max:10}] })
  assert.deepEqual(verdict.patches[0], {type:'clamp_number_range',entity_id:'item',field:'count',value:12,replacement:10,min:0,max:10})
})
test('4 deterministic patch applies only reviewed entity field', () => {
  const patch = {type:'clamp_number_range',entity_id:'item',field:'count',value:12,replacement:10}
  assert.equal(applyServerDeterministicPatch({reviewed_artifact:'a',constraint_rule_id:'r',entity_id:'item',field:'count',value:12,patch,allowed_fields:['count']}).status, 'patched')
})
test('5 structural defect requires human', () => {
  const patch = {type:'clamp_number_range',entity_id:'other',field:'count',value:12,replacement:10}
  assert.deepEqual(applyServerDeterministicPatch({reviewed_artifact:'a',constraint_rule_id:'r',entity_id:'item',field:'count',value:12,patch,allowed_fields:['count']}), {status:'needs_human',reason:'non_patchable_structural_defect'})
})
test('6 route rejection is pre-enqueue validation', () => assert.throws(() => validateHandoffRequest(request({from_role:'patch_applier',to_role:'qa_reviewer'})), e => e.code === 'pre_enqueue_validation'))
test('7 result contract mismatch is rejected', () => assert.throws(() => validateHandoffResult({...request(),kind:'handoff_result',status:'succeeded',role:'qa_reviewer',resolved_target_payload:{},target_artifact:'wrong'}, request()), e => e.code === 'output_contract_violation'))
test('8 unknown, duplicate, and missing QA rules are rejected', () => {
  const v = evaluateReviewVerdict({target_artifact:'a',resolved_target_payload:{},acceptance_ruleset:[{kind:'wat',entity_id:'x',field:'y'},{kind:'required',entity_id:'x',field:'y'},{kind:'required',entity_id:'x',field:'y'}]})
  assert.equal(v.passed, false); assert.equal(v.unknown.length, 1); assert.equal(v.duplicate.length, 1); assert.equal(v.missing.length, 1)
})
test('9 knowledge slice replay is rejected', () => assert.throws(() => validateHandoffRequest(request({knowledge_slices:['slice-1']})), e => e.code === 'unsupported_knowledge_snapshot_replay'))
test('10 Canvas frozen input contract requires target port and order', async () => {
  const { validateFrozenOutputInput } = await import('../server/src/modules/workflow-runtime/canvas-output-inputs.ts')
  assert.throws(() => validateFrozenOutputInput({portId:'p',target_port_id:'x',port_order:0,value:'x',source:{kind:'instruction'}}), /input_validation/)
})
test('11 passed verdict has no model invocation path', () => {
  const v = evaluateReviewVerdict({target_artifact:'a',resolved_target_payload:{entities:{x:{ok:'yes'}}},acceptance_ruleset:[{kind:'required',entity_id:'x',field:'ok'}]})
  assert.deepEqual(v, {passed:true,patches:[],missing:[],unknown:[],duplicate:[]})
})


const databaseUrl = process.env.DATABASE_URL_TEST

test('12 real Postgres migration and double-dispatch idempotency', { skip: !databaseUrl }, async t => {
  const pool = createPostgresPool(databaseUrl, { max: 3 })
  t.after(() => pool.end())
  await migratePostgres(pool)
  const schema = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name='agent_handoff_outbox'")
  assert.deepEqual(new Set(schema.rows.map(row => row.column_name)), new Set(['id','project_id','task_id','parent_run_id','task_run_id','handoff_id','dispatch_key','payload','state','created_at','dispatched_at']))
  const suffix = randomUUID(), projectId = `handoff-project-${suffix}`, taskId = `handoff-task-${suffix}`, contextId = `handoff-context-${suffix}`, userId = `handoff-user-${suffix}`, sessionId = `handoff-session-${suffix}`, parentRunId = `handoff-parent-${suffix}`
  const now = new Date().toISOString()
  await pool.query('INSERT INTO projects(id,name,current_context_id,current_game_spec_id,revision,created_at,updated_at,payload) VALUES($1,$2,$3,NULL,1,$4,$4,$5)', [projectId,'handoff integration',contextId,now,{}])
  await pool.query('INSERT INTO tasks(id,project_id,revision,created_at,updated_at,creation_context_snapshot,payload) VALUES($1,$2,0,$3,$3,$4,$5)', [taskId,projectId,now,{},{}])
  await pool.query('INSERT INTO identity_users(id,email,email_normalized,password_hash,display_name,status) VALUES($1,$2,$2,$3,$4,$5)', [userId,`${suffix}@example.test`,'x','handoff','active'])
  await pool.query("INSERT INTO identity_sessions(id,user_id,token_hash,csrf_token,idle_expires_at,expires_at) VALUES($1,$2,$3,$4,$5,$6)", [sessionId,userId,(suffix.replaceAll('-', '').padEnd(64, 'a')).slice(0,64),`csrf-${suffix}`,new Date(Date.now()+3600000),new Date(Date.now()+7200000)])
  await pool.query(`INSERT INTO task_runs(id,project_id,task_id,run_number,status,created_at,plan_snapshot,context_snapshot,payload) VALUES($1,$2,$3,1,'running',$4,$5,$6,$7)`, [parentRunId,projectId,taskId,now,{}, {}, {}])
  const input = request({project_id:projectId,task_id:taskId,parent_run_id:parentRunId,root_run_id:parentRunId,handoff_id:`handoff-${suffix}`,snapshot_id:`snapshot-${suffix}`,idempotency_key:`dispatch-${suffix}`})
  const first = await withTransaction(pool, ({client}) => deriveHandoffRun(client,input,userId,sessionId))
  const second = await withTransaction(pool, ({client}) => deriveHandoffRun(client,input,userId,sessionId))
  assert.deepEqual(second, first)
  const counts = await pool.query('SELECT (SELECT count(*) FROM task_runs WHERE project_id=$1 AND id=$2)::int AS runs, (SELECT count(*) FROM server_agent_jobs WHERE project_id=$1 AND idempotency_key=$3)::int AS jobs, (SELECT count(*) FROM agent_handoff_outbox WHERE project_id=$1 AND dispatch_key=$3)::int AS outbox, (SELECT state FROM agent_handoff_outbox WHERE project_id=$1 AND dispatch_key=$3) AS state', [projectId,first.taskRunId,input.idempotency_key])
  assert.deepEqual(counts.rows[0], {runs:1,jobs:1,outbox:1,state:'dispatched'})
  const trace = await pool.query(`SELECT r.payload->'trace' AS run_trace, d.payload->'trace' AS detail_trace, o.parent_run_id, o.task_run_id FROM task_runs r JOIN agent_run_details d ON d.project_id=r.project_id AND d.task_run_id=r.id JOIN agent_handoff_outbox o ON o.project_id=r.project_id AND o.task_run_id=r.id WHERE r.id=$1`, [first.taskRunId])
  assert.deepEqual(trace.rows[0].run_trace, {root_run_id:parentRunId,parent_run_id:parentRunId,handoff_id:input.handoff_id,parent_handoff_id:null,snapshot_id:input.snapshot_id})
  assert.deepEqual(trace.rows[0].detail_trace, trace.rows[0].run_trace)
  assert.equal(trace.rows[0].parent_run_id, parentRunId)
  assert.equal(trace.rows[0].task_run_id, first.taskRunId)
  const rollbackRequest = request({project_id:projectId,task_id:taskId,parent_run_id:parentRunId,root_run_id:parentRunId,handoff_id:`rollback-${suffix}`,snapshot_id:`snapshot-rollback-${suffix}`,idempotency_key:`rollback-${suffix}`})
  await assert.rejects(() => withTransaction(pool, async ({client}) => { await deriveHandoffRun(client,rollbackRequest,userId,sessionId); throw new Error('simulated dispatch breakpoint') }))
  const rolled = await pool.query('SELECT count(*)::int AS count FROM agent_handoff_outbox WHERE project_id=$1 AND dispatch_key=$2', [projectId,rollbackRequest.idempotency_key])
  assert.equal(rolled.rows[0].count, 0)
})

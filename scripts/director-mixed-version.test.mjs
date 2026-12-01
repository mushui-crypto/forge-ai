import test from 'node:test'
import assert from 'node:assert/strict'
import { AgentJobQueue } from '../server/src/modules/agent-runtime/job-queue.ts'
import { ConversationRepository } from '../server/src/modules/agent-runtime/conversation-repository.ts'
import { withTransaction } from '../server/src/persistence/postgres.ts'
import { executionFixture, until } from './lib/p09-c02-03-fixture.mjs'

test('conversation refresh keeps legacy worker replies and previews mutually exclusive', {timeout:60000}, async t=>{
  const fixture=await executionFixture()
  t.after(()=>fixture.close())
  const {pool,root,projectId,call,actors:{owner}}=fixture
  const workerId='mixed-version-fixture'
  const queue=new AgentJobQueue(pool)
  const conversations=new ConversationRepository(pool)
  const canvas=(await call(owner,root+'/canvases','POST',{})).data
  const message='## 正式方案'
  async function submit(path,prompt) {
    const response=await call(owner,path,'POST',{canvasId:canvas.id,prompt})
    assert.equal(response.status,202,JSON.stringify(response.error))
    const job=await queue.claim(workerId,projectId)
    assert.equal(job?.task_run_id,response.data.runId)
    return {job,...response.data}
  }
  async function legacyAppend(client,turn) {
    // The old worker writes the reply marker and message together. It has no message_id
    // linkage and leaves rows in the preview table untouched.
    await client.query('INSERT INTO agent_conversation_replies(task_run_id) VALUES ($1)',[turn.runId])
    return new ConversationRepository(client).append(projectId,turn.conversationId,'assistant','reply',message)
  }
  const before=await submit(root+'/conversations','旧版会话的首条任务')
  const historyMessageId=await withTransaction(pool,({client})=>legacyAppend(client,before))
  assert.equal(await queue.finishExecution(before.job,workerId,'completed'),true)

  const conversationRoute=root+'/conversations/'+before.conversationId
  const active=await submit(conversationRoute+'/messages','升级期间仍在执行的任务')
  const preview='## 正式'
  await conversations.saveReplyPreview(projectId,active.runId,preview)
  // Late short or equal-length fragments cannot replace a durable prefix.
  await conversations.saveReplyPreview(projectId,active.runId,'短')
  await conversations.saveReplyPreview(projectId,active.runId,'X'.repeat(preview.length))
  assert.equal((await pool.query('SELECT content FROM agent_director_reply_previews WHERE task_run_id=$1',[active.runId])).rows[0].content,preview)
  const snapshot=async()=>{
    const response=await call(owner,conversationRoute)
    assert.equal(response.status,200,JSON.stringify(response.error))
    return response.data
  }
  const current=await snapshot()
  assert.equal(current.progress.runs.find(run=>run.runId===active.runId).preview,preview)
  assert.deepEqual(current.messages.filter(row=>row.role==='assistant').map(row=>[row.id,row.runId]),[[historyMessageId,null]])

  const blocker=await pool.connect()
  let inFlight
  let finalMessageId
  try{
    await blocker.query('BEGIN')
    // A multi-statement refresh reads progress first and would see the preview,
    // then block here and observe the committed reply in its message read.
    await blocker.query('LOCK TABLE agent_messages IN ACCESS EXCLUSIVE MODE')
    inFlight=snapshot()
    await until(async()=>(await pool.query(`SELECT 1 FROM pg_locks
      WHERE locktype='relation' AND relation='agent_messages'::regclass AND NOT granted
        AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`)).rowCount>0,'conversation refresh waits on message read')
    finalMessageId=await legacyAppend(blocker,active)
    await blocker.query('COMMIT')
  }catch(error){
    await blocker.query('ROLLBACK')
    await inFlight?.catch(()=>{})
    throw error
  }finally{
    blocker.release()
  }
  const raced=await inFlight
  const racedPreview=raced.progress.runs.find(run=>run.runId===active.runId).preview
  const racedFinal=raced.messages.find(row=>row.id===finalMessageId)
  assert.equal(Boolean(racedPreview),!racedFinal)
  assert.equal(await queue.finishExecution(active.job,workerId,'completed'),true)
  for(const refresh of [await snapshot(),await snapshot()]){
    assert.equal(refresh.progress.runs.find(run=>run.runId===active.runId).preview,null)
    assert.deepEqual(refresh.messages.filter(row=>row.role==='assistant').map(row=>[row.id,row.runId,row.content]),[
      [historyMessageId,null,message],
      [finalMessageId,active.runId,message],
    ])
  }
  const retained=(await pool.query('SELECT content FROM agent_director_reply_previews WHERE task_run_id=$1',[active.runId])).rows[0]
  assert.equal(retained.content,preview)

  const interrupted=await submit(conversationRoute+'/messages','执行时断开连接的任务')
  await conversations.saveReplyPreview(projectId,interrupted.runId,'中断前的公开内容')
  assert.equal(await queue.markOutcomeUnknown(interrupted.job,workerId,'fixture interrupted pending invocation'),true)
  const resumed=await snapshot()
  assert.equal(resumed.runs.find(run=>run.id===interrupted.runId).jobState,'outcome_unknown')
  assert.equal(resumed.progress.runs.find(run=>run.runId===interrupted.runId).preview,'中断前的公开内容')
  assert.equal(resumed.messages.some(row=>row.runId===interrupted.runId),false)
  assert.equal(resumed.progress.runs.find(run=>run.runId===interrupted.runId).partial,'中断前的公开内容')

  const ambiguous=await submit(conversationRoute+'/messages','旧版同事务有两条回复')
  await conversations.saveReplyPreview(projectId,ambiguous.runId,'待匹配前缀')
  const ambiguousIds=await withTransaction(pool,async({client})=>{
    const first=await legacyAppend(client,ambiguous)
    const second=await new ConversationRepository(client).append(projectId,ambiguous.conversationId,'assistant','reply',message)
    return [first,second]
  })
  assert.equal(await queue.finishExecution(ambiguous.job,workerId,'completed'),true)
  const ambiguousSnapshot=await snapshot()
  for(const id of ambiguousIds)assert.equal(ambiguousSnapshot.messages.find(row=>row.id===id).runId,null,'ambiguous legacy replies must not acquire a guessed run identity')
  assert.equal(ambiguousSnapshot.progress.runs.find(row=>row.runId===ambiguous.runId).preview,null)
  assert.equal(ambiguousSnapshot.messages.find(row=>row.id===finalMessageId).runId,active.runId,'historical unique identity survives later ambiguous turns')
})

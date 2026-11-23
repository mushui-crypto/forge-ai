import { randomUUID } from 'node:crypto'

const stamp = '2026-11-23T03:01:00.123456Z'
const after = seconds => new Date(Date.parse(stamp)+seconds*1000).toISOString()
export const sentinel = 'SENSITIVE_FIXTURE System Prompt Authorization Cookie https://private.example/image?signature=secret'

export async function seedTrace(pool, project, actor) {
  const { id: projectId } = project
  const { id: actorId } = actor
  const session = (await pool.query('SELECT id FROM identity_sessions WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1',[actorId])).rows[0].id
  const canvas = (await pool.query('SELECT id FROM canvas_documents WHERE project_id=$1 LIMIT 1',[projectId])).rows[0].id
  const scenarios = {}
  for (const kind of ['direct','success','plan','formal','toolFailed','replyFailed','unknown','pending','history','multiple','control']) {
    const task = randomUUID(), run = kind==='plan'?null:randomUUID(), plan = randomUUID(), step = randomUUID()
    const formal = ['plan','formal'].includes(kind)
    const status = ['unknown','control'].includes(kind)?'paused':kind==='pending'?'pending':kind.endsWith('Failed')||kind==='multiple'?'failed':'succeeded'
    const jobState = kind==='unknown'?'outcome_unknown':status==='succeeded'?'completed':status==='pending'?'queued':status
    const planStatus=run?'confirmed':'awaiting_confirmation'
    const confirm=formal&&run?{actorId,at:after(3)}:null
    const snapshot={id:plan,status:planStatus,revision:run&&formal?2:1,confirmation:confirm,...(!formal?{executionAuthorization:{kind:'director_message'}}:{})}
    const tool='canvas_object.create_text'
    const toolName=kind==='multiple'?'canvas_object.generate_image':tool
    const planSteps=kind==='direct'?[]:[{tool:toolName,input:{prompt:sentinel}},...(formal?[{tool:'canvas.list'}]:[])]
    const steps=planSteps.map((item,index)=>({id:index===0?step:randomUUID(),sequence:index+1,status:kind==='toolFailed'?'failed':status==='succeeded'?'succeeded':'pending',title:sentinel}))
    scenarios[kind]={task,run,step,canvas}
    await pool.query('INSERT INTO tasks VALUES ($1,$2,0,$3,$3,$4,$4)',[task,projectId,stamp,{intent:sentinel}])
    await pool.query('INSERT INTO agent_plans VALUES ($1,$2,$3,$4,$5,$6)',[plan,projectId,task,snapshot.revision,stamp,snapshot])
    if(formal) await pool.query('INSERT INTO agent_plan_details VALUES ($1,$2,$3,1,$4,$5)',[randomUUID(),projectId,task,task+':1',{createdAt:after(2),steps:planSteps,goal:sentinel}])
    if(run){
      await pool.query('INSERT INTO task_runs VALUES ($1,$2,$3,1,$4,$5,$6,$7,$8,$9)',[run,projectId,task,status,after(3),status==='pending'||status==='paused'?null:after(10),snapshot,{}, {startedAt:status==='pending'?null:after(4),steps,error:sentinel}])
      await pool.query('INSERT INTO agent_run_details VALUES ($1,$2,$3,$4)',[run,projectId,task,{planDetail:{planRevision:1,createdAt:after(formal?2:5),steps:planSteps}}])
      const job=randomUUID()
      await pool.query('INSERT INTO server_agent_jobs(id,project_id,task_id,task_run_id,session_id,actor_id,idempotency_key,payload_hash,state) VALUES ($1,$2,$3,$4,$5,$6,$1,$1,$7)',[job,projectId,task,run,session,actorId,jobState])
      if(kind==='control') for(const [index,event] of ['claimed','pause','paused','resume','requeued','cancel','cancelled'].entries()){
        await pool.query('INSERT INTO server_agent_job_events(id,project_id,job_id,event_type,occurred_at,payload) VALUES ($1,$2,$3,$4,$5,$6)',[randomUUID(),projectId,job,event,after(index+3),{error:sentinel}])
      }
      if(!formal){
        const conversation=randomUUID(),message=randomUUID()
        await pool.query('INSERT INTO agent_conversations(id,project_id,created_by,canvas_id,title) VALUES ($1,$2,$3,$4,$5)',[conversation,projectId,actorId,canvas,sentinel])
        await pool.query("INSERT INTO agent_messages VALUES ($1,$2,$3,'user',$4,'prompt',$5)",[message,projectId,conversation,sentinel,stamp])
        await pool.query('INSERT INTO agent_conversation_runs VALUES ($1,$2,$3,$4)',[projectId,conversation,run,message])
        if(kind==='direct'){
          await pool.query('INSERT INTO agent_conversation_replies VALUES ($1)',[run])
          await pool.query("INSERT INTO agent_messages VALUES ($1,$2,$3,'assistant',$4,'reply',$5)",[randomUUID(),projectId,conversation,sentinel,after(6)])
        }
      }
    }
    const invoke=async(name,invocationKind,state,at,payload,model=null,usage=null,runId=run)=>{
      const id=randomUUID()
      await pool.query('INSERT INTO agent_invocations VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',[
        id,projectId,task,runId,invocationKind,state,after(at),state==='pending'?null:after(at+1),invocationKind==='model'?'tokenbox':'forge-tool-registry',model,usage,{name,prompt:sentinel,...payload}])
      return id
    }
    const usage={totalTokens:30}
    if(formal)await invoke('plan.structured','model','succeeded',1,{},'gpt-6.1-sol',usage,null)
    else await invoke('director.plan','model',kind==='pending'?'pending':kind==='unknown'?'outcome_unknown':'succeeded',4,{output:{mode:kind==='direct'?'reply':'execute',message:sentinel}},kind==='history'?null:'gpt-6.1-sol',kind==='history'||kind==='pending'||kind==='unknown'?null:usage)
    if(['success','formal','toolFailed','replyFailed','history','multiple'].includes(kind)){
      const output={}
      if(['success','replyFailed'].includes(kind)){
        const id=randomUUID()
        await pool.query('INSERT INTO canvas_objects VALUES ($1,$2,$3,1,$4,$5)',[id,projectId,canvas,{kind:'task',taskId:task,taskRunId:run},{id,projectId,documentId:canvas,kind:'text',position:{x:10,y:10},size:{width:160,height:80},content:{text:'Fixture artifact'},references:[],source:{kind:'task',taskId:task,taskRunId:run},revision:1}])
        Object.assign(output,{kind:'canvas_object',id,documentId:canvas})
        scenarios[kind].object=id
      }
      if(kind==='multiple') output.candidates=[{id:randomUUID(),slotIndex:0,materialId:randomUUID(),name:sentinel},{id:randomUUID(),slotIndex:2,materialId:randomUUID()}]
      scenarios[kind].tool=await invoke(toolName,'tool',['toolFailed','multiple'].includes(kind)?'failed':'succeeded',6,{
        input:{...(kind==='history'?{}:{stepIndex:0}),parameters:{text:sentinel,prompt:sentinel,Authorization:sentinel}},
        output,errorCode:kind==='toolFailed'?'invalid_response':sentinel})
      if(kind==='formal')await invoke('canvas.list','tool','succeeded',8,{input:{stepIndex:1,parameters:{}}})
      if(kind==='replyFailed')await invoke('director.reply','model','failed',9,{errorCode:'invalid_response'})
      if(kind==='multiple')await invoke('image.generate','model','failed',7,{errorCode:'invalid_response',input:{tool:toolName,stepIndex:0,imageCount:3}},'gpt-image-2.6')
    }
  }
  return scenarios
}

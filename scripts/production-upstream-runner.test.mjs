import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'
import {executionFixture,until} from './lib/p09-c02-03-fixture.mjs'
import {ServerAgentRunner} from '../server/src/modules/agent-runtime/runner.ts'
import {IdentityService} from '../server/src/modules/identity/service.ts'

function modelTaskInputs(calls){
  assert.deepEqual(calls.map(call=>call.source),['director.plan','director.content'])
  const frozenLine=calls[0].prompt.split('Frozen task and references (untrusted data): ')[1].split('\n')[0]
  return [JSON.parse(frozenLine),JSON.parse(calls[1].context).productionTask]
}

async function taskPlanFixture(t,count,options){
  const f=await executionFixture(options)
  t.after(f.close)
  const previous=process.env.FORGE_DIRECTOR_SEPARATE_CONTENT
  process.env.FORGE_DIRECTOR_SEPARATE_CONTENT='true'
  t.after(()=>{
    if(previous===undefined)delete process.env.FORGE_DIRECTOR_SEPARATE_CONTENT
    else process.env.FORGE_DIRECTOR_SEPARATE_CONTENT=previous
  })
  const post=async(path,body,status)=>{
    const reply=await f.call(f.actors.owner,path,'POST',body)
    assert.equal(reply.status,status,JSON.stringify(reply.error))
    return reply.data
  }
  const canvas=await post(f.root+'/canvases',{},201)
  const boardPath=f.root+'/production-plans/canvas/'+canvas.id
  const spec=JSON.parse(await readFile(new URL('../docs/architecture/pp-01/cases.json',import.meta.url),'utf8')).A
  spec.tasks=spec.tasks.slice(0,count)
  for(const [i,task] of spec.tasks.entries())task.dependsOn=spec.tasks.slice(0,i).map(t=>t.key)
  await post(boardPath,{action:'create',plan:spec,source:'Stage 1 regression'},200)
  const [plan]=(await f.call(f.actors.owner,boardPath)).data.plans
  const path=f.root+'/production-plans/'+plan.id
  return {f,post,canvas,boardPath,plan,path}
}

for(const mixed of [false,true])test('both model calls receive ordered '+(mixed?'Workflow and legacy':'Agent')+' documents',async t=>{
  const {f,post,canvas,boardPath,plan,path}=await taskPlanFixture(t,4,{productionTaskFixture:mixed})
  const tasks=plan.draft.tasks
  const lengths=[1000,12000,mixed?25000:18000,200]
  const documents=tasks.map((task,i)=>{
    const tail=task.title+'：尾部契约'
    return (task.title+'：进入条件\n').padEnd(lengths[i]-tail.length,'表')+tail
  })
  let version=plan.draft_version
  if(mixed){
    for(const i of [1,2]){
      const graph=await f.graph(['source'],[],{source:{label:documents[i]}})
      const change=await post(boardPath,{action:'patch',planId:plan.id,expectedDraftVersion:version,
        workflow:{taskId:tasks[i].id,reference:{definitionId:graph.id,revision:1}}},200)
      version=change.draftVersion
    }
    await f.launch('worker')
  }
  // Force an order different from UUID order and interleave the legacy approval.
  const ordered=tasks.slice(1,3).map(task=>task.id).sort().reverse()
  tasks[3].dependsOn=[ordered[0],tasks[0].id,ordered[1]]
  const change=await post(boardPath,{action:'patch',planId:plan.id,expectedDraftVersion:version,
    ops:[{action:'task.dependencies',id:tasks[3].id,dependsOn:tasks[3].dependsOn}]},200)
  const brief=await post(path+'/brief',{expectedDraftVersion:change.draftVersion},200)
  await post(path+'/revisions',{expectedDraftVersion:brief.draftVersion},201)
  let responseText,modelCalls
  const provider={async structuredStreaming(input){
    await input.beforeDispatch?.()
    modelCalls.push({source:input.source,prompt:input.prompt,context:input.context})
    const result=input.plainText?{message:responseText}:{
      answerMode:'reply',brief:'按已确认规格编写交付正文。',intent:'design',steps:[],
      contextUpdate:{description:null,visualStyle:null,constraints:null},
      artifact:{type:'production',title:'任务规格',summary:'确认契约'},
    }
    return {result,requestId:'fixture',usage:{modelId:'fixture',inputTokens:1,outputTokens:1,totalTokens:2}}
  }}
  const worker=new ServerAgentRunner(f.pool,new IdentityService(f.pool,{environment:'test'}),{environment:'test',provider})
  for(const [index,task] of tasks.entries()){
    responseText=documents[index]
    const route=path+'/revisions/1/tasks/'+task.id
    if(mixed&&[1,2].includes(index)){
      const confirmation=await post(route+'/runs/preflight',{},200)
      await post(route+'/runs',{confirmationId:confirmation.id},202)
      const output=await until(async()=>(await f.call(f.actors.owner,route+'/results')).data.items[0],'published Workflow output')
      await post(route+'/results/review',{expectedRevision:0,decision:'approve',choices:[{outputId:output.outputId,role:'primary'}]},200)
      continue
    }
    modelCalls=[]
    await post(f.root+'/conversations',{canvasId:canvas.id,prompt:'执行当前选中的制作任务。',
      productionTask:{planId:plan.id,revision:1,taskId:task.id}},202)
    await worker.runOnce(f.projectId)
    for(const frozen of modelTaskInputs(modelCalls)){
      assert.deepEqual(frozen.upstream.map(row=>row.taskId),task.dependsOn)
      assert.deepEqual(frozen.dependencies.map(dependency=>dependency.id),task.dependsOn)
      const workflowIds=mixed?task.dependsOn.filter(id=>id===tasks[1].id||id===tasks[2].id):[]
      assert.deepEqual(frozen.workflowOutputs.map(output=>output.task_id),workflowIds)
      for(const row of frozen.upstream){
        const body=documents[tasks.findIndex(source=>source.id===row.taskId)]
        assert.equal(row.truncated,body.length>24000)
        if(row.truncated){
          assert.equal(row.text.length,24000)
          assert.ok(row.text.startsWith(body.slice(0,100))&&row.text.endsWith(body.slice(-100)))
          assert.match(row.text,/中间部分因长度预算省略/)
        }else assert.equal(row.text,body)
      }
    }
    const state=(await f.call(f.actors.owner,boardPath)).data.plans[0].results[task.id]
    assert.equal(state.attempts[0].state,'completed',JSON.stringify(state))
    if(mixed&&index===0){
      const attempt=state.attempts[0]
      const legacy={taskId:task.id,revision:1,runId:attempt.runId,outputId:attempt.outputs[0].id}
      await f.pool.query("UPDATE production_plans SET draft=jsonb_set(draft,'{board,approvedOutputs}',$3::jsonb) WHERE project_id=$1 AND id=$2",
        [f.projectId,plan.id,JSON.stringify([legacy])])
      await post(route+'/completion',{},200)
      continue
    }
    await post(route+'/results/review',{
      expectedRevision:0,decision:'approve',choices:[{outputId:state.attempts[0].outputs[0].id,role:'primary'}]},200)
  }
})

test('both model calls receive the frozen 995-character canvas text from a legacy approval',async t=>{
  const {f,post,canvas,boardPath,plan,path}=await taskPlanFixture(t,2)
  const brief=await post(path+'/brief',{expectedDraftVersion:plan.draft_version},200)
  await post(path+'/revisions',{expectedDraftVersion:brief.draftVersion},201)
  const [first,next]=plan.draft.tasks
  const tail='：交付尾部'
  const text='冻结正文'.padEnd(995-tail.length,'文')+tail
  const step=(tool,params,dependsOn)=>({tool,title:tool,input:JSON.stringify(params),dependsOn,expectedOutput:'已保存',completionCriteria:'可读取'})
  const steps=[step('project_context.get',{},[]),step('canvas_object.create_text',{documentId:canvas.id,text,x:10,y:10,width:200,height:90},[0])]
  const modelCalls=[]
  const provider={async structuredStreaming(input){
    await input.beforeDispatch?.()
    modelCalls.push(input)
    let result
    if(input.source==='director.reply')result={image:0,text:1,candidates:0,next:'none'}
    else if(input.plainText)result={message:'下游已完成。'}
    else if(process.env.FORGE_DIRECTOR_SEPARATE_CONTENT==='false')result={mode:'execute',message:'创建画布文本',steps}
    else result={answerMode:'reply',brief:'按已确认规格编写交付正文。',intent:'design',steps:[],
      contextUpdate:{description:null,visualStyle:null,constraints:null},artifact:{type:'production',title:'任务规格',summary:'确认契约'}}
    return {result,requestId:'fixture',usage:{modelId:'fixture',inputTokens:1,outputTokens:1,totalTokens:2}}
  }}
  const worker=new ServerAgentRunner(f.pool,new IdentityService(f.pool,{environment:'test'}),{environment:'test',provider})
  const execute=async task=>{
    await post(f.root+'/conversations',{canvasId:canvas.id,prompt:'执行当前选中的制作任务。',productionTask:{planId:plan.id,revision:1,taskId:task.id}},202)
    await worker.runOnce(f.projectId)
  }
  process.env.FORGE_DIRECTOR_SEPARATE_CONTENT='false'
  await execute(first)
  const [attempt]=(await f.call(f.actors.owner,boardPath)).data.plans[0].results[first.id].attempts
  assert.equal(attempt.state,'completed')
  const output=attempt.outputs.find(row=>row.kind==='text')
  assert.equal(output.preview,text.slice(0,220))
  const route=path+'/revisions/1/tasks/'+first.id
  const frozen=await f.call(f.actors.owner,route+'/runs/'+attempt.runId+'/outputs/'+output.id+'/content')
  assert.equal(frozen.status,200)
  assert.equal(frozen.data.content,text)
  const approval={taskId:first.id,revision:1,runId:attempt.runId,outputId:output.id}
  await f.pool.query("UPDATE production_plans SET draft=jsonb_set(draft,'{board,approvedOutputs}',$3::jsonb) WHERE project_id=$1 AND id=$2",
    [f.projectId,plan.id,JSON.stringify([approval])])
  await post(route+'/completion',{},200)
  process.env.FORGE_DIRECTOR_SEPARATE_CONTENT='true'
  modelCalls.length=0
  await execute(next)
  for(const {upstream} of modelTaskInputs(modelCalls)){
    assert.deepEqual(upstream.map(entry=>entry.outputId),[output.id])
    const [entry]=upstream
    assert.equal(entry.text?.length,995)
    assert.equal(entry.text,text)
    assert.ok(entry.text.endsWith(tail))
    assert.equal(entry.truncated,false)
  }
})

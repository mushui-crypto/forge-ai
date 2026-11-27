import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'
import {executionFixture} from './lib/p09-c02-03-fixture.mjs'
import {ServerAgentRunner} from '../server/src/modules/agent-runtime/runner.ts'
import {IdentityService} from '../server/src/modules/identity/service.ts'

test('approved Stage 1 artifacts reach both T04 model calls through the published plan',async t=>{
  const f=await executionFixture()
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
  spec.tasks=spec.tasks.slice(0,4)
  for(const [i,task] of spec.tasks.entries())task.dependsOn=spec.tasks.slice(0,i).map(t=>t.key)
  await post(boardPath,{action:'create',plan:spec,source:'Stage 1 regression'},200)
  const [plan]=(await f.call(f.actors.owner,boardPath)).data.plans
  const path=f.root+'/production-plans/'+plan.id
  const brief=await post(path+'/brief',{expectedDraftVersion:plan.draft_version},200)
  await post(path+'/revisions',{expectedDraftVersion:brief.draftVersion},201)
  const documents=new Map()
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
  for(const [index,task] of plan.draft.tasks.entries()){
    responseText=('T0'+(index+1)+' 进入条件\n').padEnd([1000,12000,18000,200][index]-4,'表')+'尾部契约'
    modelCalls=[]
    await post(f.root+'/conversations',{canvasId:canvas.id,prompt:'执行当前选中的制作任务。',
      productionTask:{planId:plan.id,revision:1,taskId:task.id}},202)
    await worker.runOnce(f.projectId)
    assert.deepEqual(modelCalls.map(call=>call.source),['director.plan','director.content'])
    const upstream=JSON.parse(modelCalls[1].context).productionTask.upstream
    assert.deepEqual(new Map(upstream.map(row=>[row.taskId,row.text])),documents)
    for(const row of upstream){
      assert.equal(row.truncated,false)
      assert.ok(modelCalls[0].prompt.includes(JSON.stringify(row)))
    }
    const state=(await f.call(f.actors.owner,boardPath)).data.plans[0].results[task.id]
    assert.equal(state.attempts[0].state,'completed',JSON.stringify(state))
    await post(path+'/revisions/1/tasks/'+task.id+'/results/review',{
      expectedRevision:0,decision:'approve',choices:[{outputId:state.attempts[0].outputs[0].id,role:'primary'}]},200)
    documents.set(task.id,responseText)
  }
})

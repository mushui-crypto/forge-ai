import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import test from 'node:test'
import {executionFixture} from './lib/p09-c02-03-fixture.mjs'
import {DirectorService} from '../server/src/modules/agent-runtime/director.ts'
import {IdentityService} from '../server/src/modules/identity/service.ts'
import {ServerToolRegistry} from '../server/src/modules/agent-runtime/tool-registry.ts'
import {AuthorizationService} from '../server/src/modules/authorization/service.ts'
import {ServerModeService} from '../server/src/modules/server-mode/service.ts'
import {createPostgresRepositories,withTransaction} from '../server/src/persistence/postgres.ts'
import {resolveCanvasGenerationSources} from '../src/infrastructure/repository/canvas-generation.ts'
import {collectCanvasInputs} from '../server/src/modules/agent-runtime/canvas-inputs.ts'
import {config} from './lib/p09-b05-r1-fixture.mjs'

test('Canvas Output starts with two connected sources and fills the same object',async t=>{
  const f=await executionFixture()
  t.after(()=>f.close())
  const {actors:{owner},projectId,root,pool,call}=f
  const document=(await call(owner,root+'/canvases','POST',{})).data
  const {id:documentId}=document
  const [a,b,c]=[randomUUID(),randomUUID(),randomUUID()]
  const make=(id,content,references=[])=>({id,projectId,documentId,kind:'text',content,references,
    position:{x:20,y:30},size:{width:280,height:150},source:{kind:'manual'},revision:1})
  const target=make(c,{name:'Output',outputDraft:{type:'text',prompt:'Combine both'}})
  const first=make(a,{name:'A',text:'First source'},[{objectId:c}])
  const second=make(b,{name:'B',text:'Second source'})
  const route=root+'/canvases/'+documentId
  const before=await call(owner,route,'PATCH',{expectedRevision:document.revision,upsert:[first,second,target],deleteIds:[]})
  assert.equal(before.status,200)
  assert.equal((await pool.query('SELECT count(*)::int n FROM server_agent_jobs WHERE project_id=$1',[projectId])).rows[0].n,0)
  const identity=new IdentityService(pool,config)
  const token=decodeURIComponent(owner.cookie.match(/(?:^|; )forge_session=([^;]+)/)[1])
  const session=await identity.authenticate(token)
  const director=new DirectorService(pool,identity)
  const request={projectId,canvasId:documentId,prompt:'Combine both',generationType:'text',
    output:{sourceId:a,targetId:c,x:999,y:999},actorId:owner.user.id,session,key:randomUUID(),requestId:randomUUID()}
  await assert.rejects(director.submit(request),error=>error.cause?.code==='VALIDATION'||error.code==='VALIDATION')
  const wired=await call(owner,route,'PATCH',{expectedRevision:before.data.document.revision,
    upsert:[{...second,references:[{objectId:c}]}],deleteIds:[]})
  assert.equal(wired.status,200)
  const d=randomUUID()
  const chain=await call(owner,route,'PATCH',{expectedRevision:wired.data.document.revision,
    upsert:[{...target,references:[{objectId:d}]},make(d,{name:'D',outputDraft:{type:'text',prompt:'Use C'}})],deleteIds:[]})
  assert.equal(chain.status,200)
  const loop=await call(owner,route,'PATCH',{expectedRevision:chain.data.document.revision,
    upsert:[make(d,{outputDraft:{type:'text',prompt:'Use C'}},[{objectId:c}])],deleteIds:[]})
  assert.equal(loop.status,422)
  const downstream={...request,key:randomUUID(),output:{...request.output,sourceId:c,targetId:d}}
  await assert.rejects(director.submit(downstream),error=>error.code==='SOURCE_PENDING'||error.cause?.code==='SOURCE_PENDING')
  const run=await director.submit(request)
  assert.deepEqual(await director.submit(request),run)
  await assert.rejects(director.submit({...request,key:randomUUID()}),error=>error.cause?.code==='OUTPUT_UNAVAILABLE'||error.code==='OUTPUT_UNAVAILABLE')
  const {rows:[detail]}=await pool.query('SELECT payload FROM agent_run_details WHERE project_id=$1 AND task_run_id=$2',[projectId,run.runId])
  const generation=detail.payload.director.generation
  assert.equal(generation.targetObjectId,c)
  assert.deepEqual(detail.payload.director.fixedInputs.sources.map(source=>source.id).sort(),[a,b].sort())
  assert.deepEqual(generation.slots,[{...target.position,...target.size}])
  const {rows:[task]}=await pool.query('SELECT payload FROM tasks WHERE project_id=$1 AND id=$2',[projectId,run.taskId])
  assert.match(task.payload.intent,/First source/)
  assert.match(task.payload.intent,/Second source/)

  await pool.query("UPDATE server_agent_jobs SET state='failed' WHERE task_run_id=$1",[run.runId])
  const failed=(await call(owner,route+'/generations')).data.nodeRuns
  assert.deepEqual(failed,[{targetId:c,runId:run.runId,state:'failed',applied:null}])
  const edited=await call(owner,route,'PATCH',{expectedRevision:chain.data.document.revision,
    upsert:[{...first,content:{name:'A',text:'Edited source'}}],deleteIds:[b]})
  assert.equal(edited.status,200)
  const retry=await director.submit({...request,output:{...request.output,retryRunId:run.runId},key:randomUUID()})
  const retried=(await pool.query('SELECT payload FROM tasks WHERE project_id=$1 AND id=$2',[projectId,retry.taskId])).rows[0]
  assert.equal(retried.payload.intent,task.payload.intent)
  const retryDetail=(await pool.query('SELECT payload FROM agent_run_details WHERE task_run_id=$1',[retry.runId])).rows[0]
  assert.equal(retryDetail.payload.director.generation.sourceObjectId,generation.sourceObjectId)
  assert.equal(retryDetail.payload.director.referenceMaterialId,detail.payload.director.referenceMaterialId)
  assert.deepEqual(retryDetail.payload.director.fixedInputs,detail.payload.director.fixedInputs)
  const restored=await call(owner,route,'PATCH',{expectedRevision:edited.data.document.revision,
    upsert:[{...second,references:[{objectId:c}]}],deleteIds:[]})
  assert.equal(restored.status,200)
  const tools=new ServerToolRegistry(new AuthorizationService())
  await withTransaction(pool,async({client})=>{
    const service=new ServerModeService(createPostgresRepositories(pool,{client}))
    const result=await tools.execute({tool:'canvas_object.create_text',parameters:{documentId,text:'Combined result',x:0,y:0,width:200,height:100},
      scope:{projectId,actorId:owner.user.id,taskId:retry.taskId,taskRunId:retry.runId,idempotencyKey:request.key},generation,client,service})
    assert.equal(result.id,c)
  })
  const finished=await call(owner,route)
  assert.equal(finished.data.objects.length,4)
  const filled=finished.data.objects.find(object=>object.id===c)
  assert.equal(filled.content.text,'Combined result')
  assert.equal(filled.content.outputDraft,undefined)
  assert.deepEqual(filled.position,target.position)
  assert.ok(finished.data.objects.filter(object=>[a,b].includes(object.id)).every(object=>object.references.some(ref=>ref.objectId===c)))
  await pool.query("UPDATE server_agent_jobs SET state='completed' WHERE task_run_id=$1",[retry.runId])
  const downstreamRun=await director.submit(downstream)
  const downstreamTask=(await pool.query('SELECT payload FROM tasks WHERE id=$1',[downstreamRun.taskId])).rows[0]
  assert.match(downstreamTask.payload.intent,/Combined result/)
  const rerunRequest={...request,key:randomUUID(),output:{...request.output,replaceRunId:retry.runId,expectedCanvasRevision:finished.data.document.revision}}
  await assert.rejects(director.submit({...rerunRequest,output:{...rerunRequest.output,expectedCanvasRevision:1}}),
    error=>error.cause?.code==='CANVAS_REVISION_CONFLICT'||error.code==='CANVAS_REVISION_CONFLICT')
  const rerun=await director.submit(rerunRequest)
  assert.equal((await call(owner,route)).data.objects.find(object=>object.id===c).content.text,'Combined result')
  const nextDetail=(await pool.query('SELECT payload FROM agent_run_details WHERE task_run_id=$1',[rerun.runId])).rows[0]
  const nextTask=(await pool.query('SELECT payload FROM tasks WHERE id=$1',[rerun.taskId])).rows[0]
  assert.match(nextTask.payload.intent,/Edited source/)
  await withTransaction(pool,async({client})=>{
    const service=new ServerModeService(createPostgresRepositories(pool,{client}))
    await tools.execute({tool:'canvas_object.create_text',parameters:{documentId,text:'Updated result',x:0,y:0,width:200,height:100},
      scope:{projectId,actorId:owner.user.id,taskId:rerun.taskId,taskRunId:rerun.runId,idempotencyKey:rerunRequest.key},
      generation:nextDetail.payload.director.generation,client,service})
  })
  const replaced=(await call(owner,route)).data.objects.find(object=>object.id===c)
  assert.deepEqual(await director.submit(rerunRequest),rerun)
  const count=(await pool.query('SELECT count(*)::int AS n FROM server_agent_jobs WHERE task_run_id=$1',[rerun.runId])).rows[0].n
  assert.equal(count,1)
  assert.equal(replaced.content.text,'Updated result')
  assert.deepEqual(replaced.position,filled.position)

  const readCanvas=async()=>(await call(owner,route)).data
  const snapshot=await readCanvas()
  const downstreamNode=snapshot.objects.find(object=>object.id===d)
  const upstreamNode=snapshot.objects.find(object=>object.id===c)
  const movedPosition={x:400,y:250}
  const change=async(upsert,deleteIds=[])=>call(owner,route,'PATCH',{
    expectedRevision:(await readCanvas()).document.revision,upsert,deleteIds,
  })
  const storedDownstream=(await pool.query('SELECT payload FROM agent_run_details WHERE task_run_id=$1',[downstreamRun.runId])).rows[0]
  const publish=()=>withTransaction(pool,async({client})=>{
    const service=new ServerModeService(createPostgresRepositories(pool,{client}))
    return tools.execute({tool:'canvas_object.create_text',parameters:{documentId,text:'Downstream text',x:0,y:0,width:200,height:100},
      scope:{projectId,actorId:owner.user.id,taskId:downstreamRun.taskId,taskRunId:downstreamRun.runId,idempotencyKey:downstream.key},
      generation:storedDownstream.payload.director.generation,client,service})
  })
  assert.equal((await change([{...upstreamNode,references:[]}],[d])).status,200)
  await assert.rejects(publish(),error=>/本次结果未写入/.test(error.cause?.message??error.message))
  assert.equal((await readCanvas()).objects.some(object=>object.id===d),false)
  assert.equal((await change([upstreamNode,{...downstreamNode,position:movedPosition}])).status,200)
  await assert.rejects(publish(),error=>/本次结果未写入/.test(error.cause?.message??error.message))
  const restoredNode=(await readCanvas()).objects.find(object=>object.id===d)
  assert.ok(restoredNode.content.outputDraft)
  assert.notEqual(restoredNode.content.generationLifetime,downstreamNode.content.generationLifetime)
  assert.equal((await call(owner,route+'/generations')).data.nodeRuns.some(run=>run.targetId===d),false)
  const fresh=await director.submit({...downstream,key:randomUUID()})
  const freshDetail=(await pool.query('SELECT payload FROM agent_run_details WHERE task_run_id=$1',[fresh.runId])).rows[0]
  const laterPosition={x:520,y:290}
  assert.equal((await change([{...restoredNode,position:laterPosition}])).status,200)
  await withTransaction(pool,async({client})=>{
    const service=new ServerModeService(createPostgresRepositories(pool,{client}))
    await tools.execute({tool:'canvas_object.create_text',parameters:{documentId,text:'Fresh result',x:0,y:0,width:200,height:100},
      scope:{projectId,actorId:owner.user.id,taskId:fresh.taskId,taskRunId:fresh.runId,idempotencyKey:randomUUID()},
      generation:freshDetail.payload.director.generation,client,service})
  })
  assert.deepEqual((await readCanvas()).objects.find(object=>object.id===d).position,laterPosition)

  const changedInput=async()=> (await call(owner,route+'/generations')).data.nodeRuns.find(run=>run.targetId===d).sourcesUpdated
  assert.equal(await changedInput(),false)
  const source=(await readCanvas()).objects.find(object=>object.id===c)
  const other=make(randomUUID(),{text:'Separate node'})
  const moved={...source,position:{x:600,y:400}}
  assert.equal((await change([moved])).status,200)
  assert.equal(await changedInput(),false)
  assert.equal((await change([other,{...moved,references:[...moved.references,{objectId:other.id}]}])).status,200)
  assert.equal(await changedInput(),false)
  assert.equal((await change([moved],[other.id])).status,200)
  assert.equal((await change([other,{...moved,references:[...moved.references,{objectId:other.id}]}])).status,200)
  assert.equal(await changedInput(),false)
  assert.equal((await change([{...moved,content:{...moved.content,text:'Edited downstream input'}}])).status,200)
  assert.equal(await changedInput(),true)

})

test('Source details and execution select the same reference image',()=>{
  const image=id=>({id,mediaType:'image/png'})
  const source=(id,content)=>({id,content,references:[{objectId:'target'}]})
  const sources=[
    source('d',{outputDraft:{type:'image',prompt:''}}),
    source('b',{material:image('unused')}),
    source('e',{}),
    source('c',{text:'Image brief'}),
    source('a',{material:image('used')}),
  ]
  const rows=resolveCanvasGenerationSources(sources,'image',item=>item.content)
  assert.equal(rows.find(row=>row.source.id==='d').waiting,true)
  assert.equal(rows.find(row=>row.source.id==='e').text,'')
  assert.equal(rows.find(row=>row.source.id==='b').unusedImage,true)
  const snapshot=collectCanvasInputs(sources,'target','image')
  assert.equal(snapshot.referenceMaterialId,'used')
  assert.deepEqual(snapshot.sources.map(item=>item.id),['a','c'])
  sources[1].content.material=image('replacement-unused')
  assert.deepEqual(collectCanvasInputs(sources,'target','image'),snapshot)
  sources[4].content.material=image('replacement-used')
  assert.equal(collectCanvasInputs(sources,'target','image').referenceMaterialId,'replacement-used')
  const target={id:'target',content:{referenceSourceId:'b'},references:[]}
  const manual=collectCanvasInputs([...sources,target],'target','image')
  assert.equal(manual.referenceMaterialId,'replacement-unused')
  assert.equal(manual.missingReference,false)
  const disconnected=collectCanvasInputs([...sources.filter(item=>item.id!=='b'),target],'target','image')
  assert.equal(disconnected.referenceMaterialId,undefined)
  assert.equal(disconnected.missingReference,true)

})

import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {executionFixture,until} from './lib/p09-c02-03-fixture.mjs'

test('Workflow graph lifecycle, immutable Run, guarded copy and soft archive', {timeout:50000}, async t=>{
  const f=await executionFixture()
  t.after(()=>f.close())
  const {actors,call,root,pool,projectId}=f
  const {owner,editor,viewer,admin}=actors
  const definitions=root+'/workflows/definitions'
  const template=await f.graph(['A','B'],[['A','B','data']])
  const input={schemaVersion:2,name:'D02 Integration',nodes:template.nodes,edges:template.edges}
  const created=await call(owner,definitions,'POST',input)
  assert.equal(created.status,201,JSON.stringify(created.error))
  const id=created.data.id,path=definitions+'/'+id
  const first=await call(owner,path+'?revision=1')
  assert.deepEqual(first.data.nodes,input.nodes)
  assert.deepEqual(first.data.edges,input.edges)
  const runPath=root+'/workflows/executions'
  const command={definitionId:id,definitionRevision:1,scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[]}
  assert.equal((await call(owner,runPath+'/preflight','POST',command)).status,200)
  assert.equal((await call(viewer,runPath+'/preflight','POST',command)).status,404)
  const worker=await f.launch('worker')
  const run=await call(owner,runPath,'POST',command)
  assert.equal(run.status,202,JSON.stringify(run.error))
  const historyPath=runPath+'/'+run.data.executionId
  const readRun=()=>call(owner,historyPath)
  const before=await until(async()=>{const value=await readRun();return value.data?.execution.status==='succeeded'&&value.data},'D02 Run success')
  assert.equal(before.execution.definitionRevision,1)
  assert.ok(before.committedOutputCount>0)
  assert.ok(worker.messages.some(item=>item.event==='fake.start'))

  const wrongPort={...input.edges[0],to:{nodeId:'B',portId:'missing'}}
  const invalid=await call(editor,path,'PATCH',{...input,expectedRevision:1,edges:[wrongPort]})
  assert.equal(invalid.status,422,JSON.stringify(invalid.error))
  const wrongRegistry={...input.nodes[0],registryVersion:'unregistered'}
  assert.equal((await call(editor,path,'PATCH',{...input,expectedRevision:1,nodes:[wrongRegistry,input.nodes[1]]})).status,422)
  const saved=await call(editor,path,'PATCH',{
    ...input,expectedRevision:1,name:'D02 Revised',edges:[],nodes:[{...input.nodes[0],parameters:{label:'Modified'}},input.nodes[1]],
  })
  assert.equal(saved.status,200,JSON.stringify(saved.error))
  assert.equal(saved.data.revision,2)
  assert.deepEqual((await call(owner,path)).data,saved.data)
  assert.deepEqual((await call(owner,path+'?revision=1')).data,first.data)
  assert.equal((await call(owner,path,'PATCH',{...input,expectedRevision:1})).status,409)
  assert.equal((await call(viewer,path,'PATCH',{...input,expectedRevision:2})).status,404)
  assert.deepEqual((await readRun()).data.definition,before.definition)
  assert.equal((await readRun()).data.committedOutputCount,before.committedOutputCount)

  const copyKey=randomUUID(),copyBody={expectedRevision:2,name:'D02 Copy'}
  const copy=await call(owner,path+'/copy','POST',copyBody,copyKey)
  assert.equal(copy.status,201,JSON.stringify(copy.error))
  assert.notEqual(copy.data.id,id)
  assert.equal(copy.data.revision,1)
  assert.deepEqual(copy.data.nodes.map(({id,type})=>({id,type})),saved.data.nodes.map(({id,type})=>({id,type})))
  assert.deepEqual(copy.data.edges,saved.data.edges)
  assert.deepEqual(copy.data.nodes,saved.data.nodes)
  assert.equal((await call(owner,path+'/copy','POST',copyBody,copyKey)).data.id,copy.data.id)
  assert.equal((await call(owner,path+'/copy','POST',{...copyBody,name:'Changed'},copyKey)).status,409)
  assert.equal((await call(owner,runPath+'?definitionId='+copy.data.id)).data.items.length,0)
  assert.equal((await call(owner,path+'/archive','POST',{expectedRevision:1})).status,409)
  assert.equal((await call(admin,path+'/archive','POST',{expectedRevision:2})).status,404)

  const archiveKey=randomUUID()
  assert.equal((await call(owner,path+'/archive','POST',{expectedRevision:2},archiveKey)).status,200)
  assert.equal((await call(owner,path+'/archive','POST',{expectedRevision:2},archiveKey)).status,200)
  const catalog=root+'/workflows/catalog'
  assert.ok(!(await call(owner,catalog)).data.items.find(item=>item.id===id))
  const archived=(await call(owner,catalog+'?archived=true')).data.items.find(item=>item.id===id)
  assert.equal(archived.archived,true)
  assert.equal(archived.recentRunRevision,1)
  assert.equal((await call(owner,runPath+'/preflight','POST',command)).status,404)
  assert.equal((await call(owner,runPath,'POST',command)).status,404)
  assert.deepEqual((await readRun()).data.definition,before.definition)
  assert.equal((await readRun()).data.committedOutputCount,before.committedOutputCount)
  assert.equal((await pool.query('SELECT count(*)::int n FROM workflow_executions WHERE project_id=$1',[projectId])).rows[0].n,1)
})

test('Workflow catalog and Canvas locations preserve project scope and pinned Revision', {timeout:40000}, async t=>{
  const f=await executionFixture()
  t.after(()=>f.close())
  const {actors,call,root}=f
  const {owner,editor,viewer}=actors
  const original=await f.graph(['A'],[])
  const [first,second]=[await f.canvas(original),await f.canvas(original)]
  const path=root+'/workflows/definitions/'+original.id
  const updated=await call(editor,path,'PATCH',{name:'Renamed Workflow',expectedRevision:1})
  assert.equal(updated.status,200,JSON.stringify(updated.error))
  const locations=await call(owner,path+'/canvas-locations?revision=2')
  assert.equal(locations.status,200,JSON.stringify(locations.error))
  assert.deepEqual(locations.data.items.map(({id,exact})=>({id,exact})).sort((a,b)=>a.id.localeCompare(b.id)),
    [first,second].map(({document})=>({id:document.id,exact:false})).sort((a,b)=>a.id.localeCompare(b.id)))
  for(const canvas of [first,second]){
    const read=await call(owner,root+'/canvases/'+canvas.document.id)
    assert.equal(read.data.document.revision,canvas.document.revision)
    assert.deepEqual(read.data.objects.map(object=>object.id).sort(),canvas.objects.map(object=>object.id).sort())
    const bound=read.data.objects.find(object=>object.content.workflowBinding?.workflowDefinitionId===original.id)
    assert.equal(bound.id,canvas.objects[0].id)
    assert.equal(bound.content.workflowBinding.definitionRevision,1)
  }
  const visible=await call(owner,root+'/workflows/catalog?q=RENAMED')
  assert.equal(visible.data.items[0].revision,2)
  assert.ok(Number.isFinite(Date.parse(visible.data.items[0].updatedAt)))
  assert.deepEqual((await call(owner,path+'/revisions')).data.items.map(item=>item.revision),[2,1])
  assert.deepEqual((await call(viewer,path+'/canvas-locations?revision=1')).data.items,[])
  assert.deepEqual((await call(viewer,root+'/workflows/catalog?q=renamed')).data.items,[])
  const other=(await call(owner,'/api/v1/projects','POST',{name:'D02 separate project'})).data.project.id
  const otherPath='/api/v1/projects/'+other+'/workflows/definitions/'+original.id
  assert.equal((await call(owner,otherPath+'/canvas-locations?revision=1')).status,404)
  assert.equal((await call(owner,otherPath+'/copy','POST',{expectedRevision:2,name:'Spoof'})).status,404)
  assert.equal((await call(owner,otherPath+'/archive','POST',{expectedRevision:2})).status,404)
})

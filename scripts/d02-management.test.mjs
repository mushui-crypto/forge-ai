import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {ServerModeService} from '../server/src/modules/server-mode/service.ts'
import {createD2TextRuntime} from '../server/src/modules/workflow-runtime/d2-text.ts'
import {assetImageSource} from '../server/src/modules/workflow-runtime/asset-image-source.ts'
import {canvasImageSource} from '../server/src/modules/workflow-runtime/executor.ts'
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

test('Workflow copy keeps authorized active and inactive Image AssetVersions fixed', {timeout:40000}, async t=>{
  const {registry}=createD2TextRuntime({},{
    projectId:null,model:'fixture-text',dispatchLimit:4,maxPromptBytes:4096,maxOutputTokens:128,timeoutMs:1000,
  },'stub',{model:'fixture-image',dispatchLimit:4,referenceImages:true})
  const f=await executionFixture({apiManifests:registry.manifests})
  t.after(()=>f.close())
  const {actors,call,root,projectId,repos,pool}=f
  const {owner,editor,viewer}=actors
  const service=new ServerModeService(repos,registry)
  const material=()=>{
    const id=randomUUID()
    return {id,uri:'forge-material:///'+id,mediaType:'image/png',mock:false}
  }
  const versionInput={actual:{width:1,height:1,format:'png',sizeBytes:80},source:{kind:'manual'},changeNote:'Fixture image'}
  const createAsset=id=>service.createAsset(id,{
    ...versionInput,name:'Fixture Image',type:'image',material:material(),
    specification:{usage:'Workflow test',visualStyle:'',target:{width:null,height:null,format:null,engine:null},constraints:[],referenceAssetIds:[]},
  })
  const asset=await createAsset(projectId)
  const newer=await service.appendAssetVersion(projectId,asset.asset.id,1,{...versionInput,material:material()})
  const other=(await call(owner,'/api/v1/projects','POST',{name:'D1 separate asset project'})).data.project
  const foreign=await createAsset(other.id)
  const fixed={assetId:asset.asset.id,versionId:asset.version.id}
  const foreignRef={assetId:foreign.asset.id,versionId:foreign.version.id}
  const node=(id,manifest,parameters,settings)=>({
    id,type:manifest.typeId,nodeSchemaVersion:manifest.nodeSchemaVersion,registryVersion:manifest.registryVersion,
    inputs:manifest.inputs,outputs:manifest.outputs,parameters,...(settings?{inputSettings:settings}:{}),
  })
  const image=registry.resolve(assetImageSource.type,assetImageSource.nodeSchemaVersion,assetImageSource.registryVersion)
  const text=registry.manifests.find(item=>item.typeId==='asset.text@1'&&item.executable&&item.inputs.length===0)
  const active=node('active',image,fixed)
  const inactive=node('inactive',text,{text:'Kept active'},{image:fixed})
  const definitions=root+'/workflows/definitions'
  const create=async nodes=>{
    const result=await call(owner,definitions,'POST',{name:'D1 pinned image input',schemaVersion:2,nodes,edges:[]})
    assert.equal(result.status,201,JSON.stringify(result.error))
    return result.data
  }
  const copy=(actor,definition,key=randomUUID())=>call(actor,definitions+'/'+definition.id+'/copy','POST',
    {name:'D1 pinned image copy',expectedRevision:definition.revision},key)
  const source=await create([active,inactive])
  const key=randomUUID()
  const result=await copy(editor,source,key)
  assert.equal(result.status,201,JSON.stringify(result.error))
  assert.notEqual(result.data.id,source.id)
  assert.equal(result.data.revision,1)
  assert.deepEqual(result.data.nodes,[active,inactive])
  assert.notEqual(result.data.nodes[0].parameters.versionId,newer.version.id)
  assert.equal((await copy(editor,source,key)).data.id,result.data.id)
  assert.equal((await copy(viewer,source)).status,404)
  assert.deepEqual((await call(owner,definitions+'/'+source.id)).data.nodes,[active,inactive])
  assert.deepEqual((await call(owner,definitions+'/'+result.data.id)).data.nodes,[active,inactive])
  const storedAsset=await call(owner,root+'/assets/'+asset.asset.id)
  assert.equal(storedAsset.data.asset.currentVersionId,newer.version.id)
  assert.deepEqual(storedAsset.data.versions.map(({id})=>id),[asset.version.id,newer.version.id])

  const canvas=await call(owner,root+'/canvases','POST',{})
  assert.equal(canvas.status,201,JSON.stringify(canvas.error))
  const placement=root+'/canvases/'+canvas.data.id+'/workflow-placement'
  const place=(definition,revision)=>call(editor,placement,'POST',{
    definitionId:definition.id,definitionRevision:definition.revision,expectedCanvasRevision:revision,
  })
  const placed=await place(source,canvas.data.revision)
  assert.equal(placed.status,200,JSON.stringify(placed.error))
  const next=await place(source,placed.data.document.revision)
  assert.equal(next.status,200,JSON.stringify(next.error))
  assert.notEqual(next.data.definitionId,source.id)
  assert.deepEqual((await call(owner,definitions+'/'+next.data.definitionId)).data.nodes,[active,inactive])

  const external=registry.resolve(canvasImageSource.type,canvasImageSource.nodeSchemaVersion,canvasImageSource.registryVersion)
  const legacyOutput=registry.manifests.find(item=>item.typeId==='output.canvas@1')
  for(const [nodes,expectedStatus] of [
    [[{...active,parameters:foreignRef},inactive],404],
    [[active,{...inactive,inputSettings:{image:foreignRef}}],404],
    [[{...active,parameters:{assetId:fixed.assetId,versionId:foreignRef.versionId}}],404],
    [[node('external',external,{})],422],
    [[node('old-output',legacyOutput,{canvasId:randomUUID(),strategy:'history'})],422],
  ]){
    const blocked=await create(nodes)
    const rejected=await copy(editor,blocked)
    assert.equal(rejected.status,expectedStatus,JSON.stringify(rejected.error))
    if(expectedStatus===404)assert.equal((await place(blocked,next.data.document.revision)).status,404)
  }
  assert.equal((await pool.query("SELECT count(*)::int n FROM command_receipts WHERE project_id=$1 AND operation_name='workflow.copy'",[projectId])).rows[0].n,1)
})

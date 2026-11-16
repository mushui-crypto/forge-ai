import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createServer} from 'node:net'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import sharp from 'sharp'
import {executionFixture} from './lib/p09-c02-03-fixture.mjs'
import {config} from './lib/p09-b05-r1-fixture.mjs'
import {IdentityService} from '../server/src/modules/identity/service.ts'
import {S3StorageAdapter} from '../server/src/modules/storage/provider.ts'
import {WorkflowExecutionApi} from '../server/src/modules/workflow-runtime/api.ts'
import {cleanupRetainedOutput} from '../server/src/modules/workflow-runtime/output-cleanup.ts'
import {NodeExecutorRegistry} from '../server/src/modules/workflow-runtime/executor.ts'
import {assertMediaIsolation} from '../server/src/modules/workflow-runtime/media-isolation.ts'
import {WorkflowScheduler} from '../server/src/modules/workflow-runtime/scheduler.ts'
import {stageMedia} from '../server/src/modules/workflow-runtime/output-staging.ts'
import {createNodeRegistry} from '../src/infrastructure/repository/workflow-node-registry.ts'

test('Output Cards preserve confirmed Workflow results in isolated PostgreSQL', {timeout:90000}, async t=>{
  const media=await assertMediaIsolation().then(()=>true,()=>false)
  const bucket=`forge-cards-${randomUUID()}`
  const quotas={
    FORGE_OUTPUT_RUN_MEDIA_BYTES:String(10*1024**2),
    FORGE_OUTPUT_PROJECT_MEDIA_BYTES:String(50*1024**2),
    FORGE_OUTPUT_PROJECT_STAGING_BYTES:String(10*1024**2),
  }
  Object.assign(process.env,quotas)
  let promotionSocket
  if(media){
    const folder=await mkdtemp(join(tmpdir(),'forge-card-promotion-'))
    promotionSocket=join(folder,'worker.sock')
    const peer=createServer(socket=>{
      let buffer=Buffer.alloc(0)
      socket.on('error',()=>{})
      socket.on('data',async chunk=>{
        buffer=Buffer.concat([buffer,chunk])
        const end=buffer.indexOf(10)
        if(end<0)return
        const request=JSON.parse(buffer.subarray(0,end).toString())
        const bytes=buffer.subarray(end+1)
        if(bytes.length<request.byteLength)return
        socket.removeAllListeners('data')
        try{
          const {width,height}=await sharp(bytes).metadata()
          socket.end(JSON.stringify({...request,status:'verified',width,height})+'\n')
        }catch{socket.destroy()}
      })
    })
    await new Promise(resolve=>peer.listen(promotionSocket,resolve))
    t.after(async()=>{await new Promise(resolve=>peer.close(resolve));await rm(folder,{recursive:true,force:true})})
  }
  const f=await executionFixture({localStorage:media,storageBucket:bucket,outputQuota:quotas,promotionSocket})
  const {pool,projectId,actors,root,call,repos}=f
  const storage=media?new S3StorageAdapter({
    endpoint:'http://127.0.0.1:9000',region:'us-east-1',bucket,
    accessKeyId:'forge-local-s3',secretAccessKey:'forge-local-only-secret',forcePathStyle:true,allowedOrigins:['http://localhost'],
  }):undefined
  t.after(async()=>{
    try {
      if(storage){
        const {rows}=await pool.query('SELECT storage_key FROM material_metadata WHERE project_id=$1',[projectId])
        for(const row of rows)if(row.storage_key)await storage.delete(row.storage_key)
      }
    }finally{storage?.close();await f.close()}
  })
  if(!media)t.diagnostic('Image publication and byte read require Linux decoder isolation. Running inline-text assertions.')
  const identity=new IdentityService(pool,config)
  const session=await identity.authenticate(decodeURIComponent(actors.owner.cookie.match(/(?:^|; )forge_session=([^;]+)/)[1]))
  const outputs=[{id:'text',name:'text',direction:'output',dataType:'text@1',required:true,multiple:true}]
  if(media)outputs.push({id:'image',name:'image',direction:'output',dataType:'material.image@1',required:true})
  const manifest={...f.manifest,inputs:[],outputs}
  const registry=createNodeRegistry([manifest]).value
  const definition={
    id:randomUUID(),projectId,revision:1,schemaVersion:2,name:'Output Card test',createdAt:new Date().toISOString(),
    nodes:[{id:'generate',type:manifest.typeId,nodeSchemaVersion:1,registryVersion:manifest.registryVersion,parameters:{label:'Output'},inputs:[],outputs}],
    edges:[],
  }
  await repos.workflows.saveDefinition(projectId,definition,null,{schemaVersion:2,registry})
  const api=new WorkflowExecutionApi(pool,identity,{registry})
  const createRun=()=>api.create(projectId,actors.owner.user.id,session,randomUUID(),{
    definitionId:definition.id,definitionRevision:1,scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[],
  },randomUUID())
  const image=async color=>media?sharp({create:{width:2,height:3,channels:3,background:color}}).png().toBuffer():null
  async function run(text,bytes){
    const executor={
      type:manifest.typeId,nodeSchemaVersion:1,registryVersion:manifest.registryVersion,executorId:manifest.executorId,
      executorVersion:manifest.adapterVersion,inputSchema:[],outputSchema:outputs,
      execute:async()=>({
        outputs:{text:['first',text],...(bytes?{image:null}:{})},
        ...(bytes?{media:[{portId:'image',itemIndex:0,bytes,mediaType:'image/png'}]}:{}),
      }),
    }
    const worker=new WorkflowScheduler(pool,{executors:new NodeExecutorRegistry(registry,[executor]),outputStorage:storage})
    const {result}=await createRun()
    await worker.runOnce(projectId)
    assert.equal((await worker.state.read(result.job)).execution.status,'succeeded')
    const executionId=result.execution.id
    const response=await call(actors.owner,`${root}/workflows/executions/${executionId}/outputs`)
    assert.equal(response.status,200)
    return {
      executionId,
      refs:response.data.items[0].slots.filter(slot=>slot.dataType!=='text@1'||slot.itemIndex===1)
        .map(slot=>({executionId,outputId:slot.outputId})),
    }
  }
  const path=`${root}/workflows/output-cards`
  const owner=actors.owner
  const originalBytes=await image('red')
  const original=await run('旧版全文\n第二行',originalBytes)
  const addKey=randomUUID()
  const added=await call(owner,path+'/workflow-items','POST',{name:'从 Workflow 添加',items:original.refs},addKey)
  assert.equal(added.status,201,JSON.stringify(added.error))
  assert.deepEqual((await call(owner,path+'/workflow-items','POST',{name:'从 Workflow 添加',items:original.refs},addKey)).data,added.data)
  const secondSource=await run('新加入的结果',await image('green'))
  const appendedWorkflow=await call(owner,path+'/'+added.data.id+'/workflow-items','POST',{items:secondSource.refs})
  assert.equal(appendedWorkflow.status,200,JSON.stringify(appendedWorkflow.error))
  assert.deepEqual(appendedWorkflow.data.items,[...original.refs,...secondSource.refs])
  const createKey=randomUUID()
  const created=await call(owner,path,'POST',{name:'交付结果'},createKey)
  assert.equal(created.status,201,JSON.stringify(created.error))
  assert.deepEqual((await call(owner,path,'POST',{name:'交付结果'},createKey)).data,created.data)
  const card=`${path}/${created.data.id}`
  const draft=(expectedDraftRevision,items)=>call(owner,card+'/draft','PATCH',{expectedDraftRevision,items})
  const confirm=(expectedDraftRevision,key=randomUUID())=>call(owner,card+'/versions','POST',{expectedDraftRevision},key)
  assert.equal((await confirm(1)).error.code,'EMPTY_OUTPUT_CARD')
  assert.equal((await draft(1,[{...original.refs[0],executionId:randomUUID()}])).status,404)
  assert.equal((await draft(1,[original.refs[0],original.refs[0]])).status,422)
  const saved=await draft(1,original.refs)
  assert.equal(saved.status,200,JSON.stringify(saved.error))
  assert.deepEqual((await call(owner,card)).data.items,original.refs)
  const confirmKey=randomUUID()
  if(media){
    const changeState=state=>pool.query(`
      UPDATE material_metadata SET payload=jsonb_set(payload,'{storageState}',to_jsonb($2::text))
      WHERE material_id IN (SELECT material_id FROM workflow_output_slots WHERE execution_id=$1 AND material_id IS NOT NULL)`,
      [original.executionId,state])
    await changeState('deletion_pending')
    assert.equal((await confirm(2,confirmKey)).error.code,'OUTPUT_UNAVAILABLE')
    assert.equal((await call(owner,card)).data.latestConfirmedVersion,0)
    assert.deepEqual((await call(owner,card+'/versions')).data.items,[])
    await changeState('referenced')
  }
  const results=await Promise.all([confirm(2,confirmKey),confirm(2,confirmKey)])
  for(const response of results)assert.equal(response.status,201,JSON.stringify(response.error))
  assert.deepEqual(results[0].data,results[1].data)
  assert.deepEqual((await confirm(2)).data,results[0].data)
  assert.equal((await confirm(1,confirmKey)).error.code,'IDEMPOTENCY_CONFLICT')
  assert.equal((await draft(1,[])).error.code,'DRAFT_REVISION_CONFLICT')

  const changed=await run('新版文本',await image('blue'))
  const edited=await draft(2,[changed.refs.at(-1),...original.refs.slice(0,-1)])
  assert.equal(edited.status,200,JSON.stringify(edited.error))
  assert.equal((await confirm(3)).data.version,2)
  const competingEdits=await Promise.all([draft(3,[]),draft(3,[changed.refs.at(-1)])])
  assert.deepEqual(competingEdits.map(result=>result.status).sort(),[200,409])
  const latestDraft=await call(owner,card)
  assert.equal((await draft(latestDraft.data.draftRevision,[])).status,200)
  assert.deepEqual((await confirm(2,confirmKey)).data,results[0].data)
  const page=await call(owner,card+'/versions?limit=1')
  assert.deepEqual(page.data.items.map(entry=>entry.version),[1])
  assert.equal(page.data.nextAfter,1)
  assert.deepEqual((await call(owner,card+'/versions?after=1')).data.items.map(entry=>entry.version),[2])
  assert.deepEqual((await call(owner,card+'/versions/1')).data,results[0].data)
  assert.equal((await call(owner,`${card}/versions/1/items/${changed.refs.at(-1).outputId}/content`)).status,404)
  for(const role of ['admin','viewer'])assert.equal((await call(actors[role],card+'/versions/1')).status,404)
  const other=await call(owner,'/api/v1/projects','POST',{name:'Other'})
  assert.equal((await call(owner,card.replace(projectId,other.data.project.id))).status,404)
  await assert.rejects(pool.query('DELETE FROM workflow_executions WHERE project_id=$1 AND id=$2',[projectId,original.executionId]),/foreign key|cannot be deleted/)
  await assert.rejects(pool.query('DELETE FROM workflow_output_card_version_items WHERE card_id=$1',[created.data.id]),/immutable/)

  if(media){
    const {rows:[slot]}=await pool.query('SELECT material_id,operation_id FROM workflow_output_slots WHERE execution_id=$1 AND material_id IS NOT NULL',[original.executionId])
    await pool.query("UPDATE workflow_output_operations SET updated_at=now()-interval '8 days' WHERE operation_id=$1",[slot.operation_id])
    assert.equal(await cleanupRetainedOutput(pool,storage,slot.operation_id),false)
    // Remove only the original Workflow reference, leaving Card references as the Material API's protection.
    await pool.query("DELETE FROM material_references WHERE material_id=$1 AND owner_type='workflow_output'",[slot.material_id])
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM material_references WHERE material_id=$1 AND owner_type='output_card_version'",[slot.material_id])).rows[0].count,2)
    assert.equal((await call(owner,`${root}/storage/materials/${slot.material_id}`,'DELETE',{})).error.code,'MATERIAL_REFERENCED')

    const {result}=await createRun()
    const workerId='output-card-cleanup'
    const worker=new WorkflowScheduler(pool,{workerId,outputStorage:storage})
    const job=await worker.queue.claim(workerId,projectId)
    const node=result.execution.nodeRuns[0]
    const binding=(await worker.queue.getSnapshot(projectId,result.execution.id)).snapshot.executionPlan.bindings[0]
    await worker.state.begin(job,workerId,node.id,binding,{})
    await stageMedia(pool,storage,job,workerId,node.id,{image:null,text:['discard']},[{portId:'image',itemIndex:0,bytes:originalBytes,mediaType:'image/png'}])
    await worker.state.commit(job,workerId,node.id,null,'cancelled')
    await worker.state.finalize(job,workerId,'cancelled')
    const {rows:[staged]}=await pool.query(`
      UPDATE workflow_output_operations SET updated_at=now()-interval '8 days' WHERE node_run_id=$1
      RETURNING operation_id,staging_payload`,[node.id])
    assert.equal(await cleanupRetainedOutput(pool,storage,staged.operation_id),true)
    await assert.rejects(storage.readObject(staged.staging_payload.media[0].key,1024))
  }

  const historyContent=async ref=>{
    const response=await call(owner,`${card}/versions/1/items/${ref.outputId}/content`)
    assert.equal(response.status,200,JSON.stringify(response.error))
    return response.data
  }
  const listed=await call(owner,path)
  assert.equal(listed.data.items.find(item=>item.id===created.data.id).latestConfirmedVersion,2)
  assert.equal((await call(actors.viewer,path)).status,404)
  const summary=await call(owner,`${card}/versions/1/items/${original.refs.at(-1).outputId}/content?preview=true`)
  assert.equal(summary.status,200)
  assert.equal(summary.data.value,'旧版全文\n第二行')
  if(media){
    const thumbnail=await call(owner,`${card}/versions/1/items/${original.refs[0].outputId}/content?preview=true`)
    assert.equal(thumbnail.status,200,JSON.stringify(thumbnail.error))
    assert.equal(thumbnail.data.mediaType,'image/webp')
    assert.equal((await sharp(Buffer.from(thumbnail.data.content,'base64')).metadata()).format,'webp')
  }
  assert.equal((await historyContent(original.refs.at(-1))).value,'旧版全文\n第二行')
  if(media)assert.deepEqual(Buffer.from((await historyContent(original.refs[0])).content,'base64'),originalBytes)
  const versionPath=card+'/versions/1'
  const itemRoute=ref=>`${versionPath}/items/${ref.outputId}`
  const textRef=original.refs.at(-1)
  const textBytes=Buffer.from('旧版全文\n第二行')
  const download=async(actor,path)=>{
    const response=await fetch(f.base+path,{headers:{cookie:actor.cookie}})
    return {status:response.status,headers:response.headers,bytes:Buffer.from(await response.arrayBuffer())}
  }
  const single=await download(owner,itemRoute(textRef)+'/download')
  assert.equal(single.status,200)
  assert.match(single.headers.get('content-disposition'),/\.txt/)
  assert.deepEqual(single.bytes,textBytes)
  const zipQuery=new URLSearchParams(original.refs.map(ref=>['outputId',ref.outputId]))
  const archive=await download(owner,`${versionPath}/zip?${zipQuery}`)
  assert.equal(archive.status,200)
  assert.equal(archive.headers.get('content-type'),'application/zip')
  const entries=[]
  for(let offset=0; archive.bytes.readUInt32LE(offset)===0x04034b50;){
    const size=archive.bytes.readUInt32LE(offset+18),nameLength=archive.bytes.readUInt16LE(offset+26)
    const start=offset+30+nameLength+archive.bytes.readUInt16LE(offset+28)
    entries.push(archive.bytes.subarray(start,start+size))
    offset=start+size
  }
  assert.deepEqual(entries,media?[originalBytes,textBytes]:[textBytes])
  assert.equal((await download(owner,`${versionPath}/zip?outputId=${changed.refs.at(-1).outputId}`)).status,404)
  assert.equal((await download(actors.viewer,itemRoute(textRef)+'/download')).status,404)

  const promote=(ref,body,key)=>call(owner,itemRoute(ref)+'/promote','POST',body,key)
  const newKey=randomUUID()
  const savedText=await promote(textRef,{name:'保留旧版文本'},newKey)
  assert.equal(savedText.status,201,JSON.stringify(savedText.error))
  assert.equal(savedText.data.versionNumber,1)
  assert.deepEqual((await promote(textRef,{name:'保留旧版文本'},newKey)).data,savedText.data)
  const appendKey=randomUUID()
  const target={assetId:savedText.data.assetId,expectedRevision:1}
  const appended=await promote(textRef,target,appendKey)
  assert.equal(appended.status,201,JSON.stringify(appended.error))
  assert.equal(appended.data.assetId,savedText.data.assetId)
  assert.equal(appended.data.versionNumber,2)
  assert.deepEqual((await promote(textRef,target,appendKey)).data,appended.data)
  assert.equal((await promote(textRef,target)).error.code,'ASSET_REVISION_CONFLICT')
  assert.equal((await promote(textRef,{...target,expectedRevision:2},appendKey)).error.code,'IDEMPOTENCY_CONFLICT')
  const {rows:[savedMaterial]}=await pool.query(`
    SELECT m.payload,p.version_number FROM asset_version_materials v
    JOIN material_metadata m USING(project_id,material_id)
    JOIN asset_versions p ON p.project_id=v.project_id AND p.id=v.version_id
    WHERE v.version_id=$1`,[appended.data.versionId])
  assert.equal(savedMaterial.payload.content,textBytes.toString())
  assert.equal(savedMaterial.version_number,2)
  if(media){
    const imageRef=original.refs[0]
    assert.deepEqual((await download(owner,itemRoute(imageRef)+'/download')).bytes,originalBytes)
    const createdImage=await promote(imageRef,{name:'保留旧图'})
    assert.equal(createdImage.status,201,JSON.stringify(createdImage.error))
    assert.equal((await promote(imageRef,{assetId:savedText.data.assetId,expectedRevision:2})).error.code,'ASSET_TYPE_MISMATCH')
    const imageCommand={assetId:createdImage.data.assetId,expectedRevision:1}
    const imageKey=randomUUID()
    const appendedImage=await promote(imageRef,imageCommand,imageKey)
    assert.equal(appendedImage.status,201,JSON.stringify(appendedImage.error))
    assert.equal(appendedImage.data.versionNumber,2)
    const replayedImage=await promote(imageRef,imageCommand,imageKey)
    assert.equal(replayedImage.status,201,JSON.stringify(replayedImage.error))
    assert.deepEqual(replayedImage.data,appendedImage.data)
    const {rows:[versionCount]}=await pool.query(
      'SELECT count(*)::int AS count FROM asset_versions WHERE project_id=$1 AND asset_id=$2',
      [projectId,createdImage.data.assetId])
    assert.equal(versionCount.count,2)
    const {rows:[imageMaterial]}=await pool.query(`
      SELECT m.storage_key,m.material_id,s.material_id AS source_material_id
      FROM asset_version_materials v JOIN material_metadata m USING(project_id,material_id)
      JOIN workflow_output_slots s ON s.output_id=$2 WHERE v.version_id=$1`,[appendedImage.data.versionId,imageRef.outputId])
    assert.equal(imageMaterial.material_id,imageMaterial.source_material_id)
    assert.deepEqual(Buffer.from(await storage.readObject(imageMaterial.storage_key,1024)),originalBytes)
  }
  assert.equal((await call(actors.editor,`${card}/versions/1/items/${original.refs.at(-1).outputId}/content`)).status,200)
  await pool.query("UPDATE project_memberships SET status='removed' WHERE project_id=$1 AND user_id=$2",[projectId,actors.editor.user.id])
  assert.equal((await call(actors.editor,`${card}/versions/1/items/${original.refs.at(-1).outputId}/content`)).status,404)
})

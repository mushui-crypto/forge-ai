import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {test} from 'node:test'
import sharp from 'sharp'
import {executionFixture} from './lib/p09-c02-03-fixture.mjs'
import {S3StorageAdapter} from '../server/src/modules/storage/provider.ts'
import {mediaSha} from '../server/src/modules/workflow-runtime/output-staging.ts'

test('Output Card retains generated image and text after replacement and deletion',async t=>{
  const bucket='forge-canvas-card-'+randomUUID()
  const f=await executionFixture({localStorage:true,storageBucket:bucket})
  const {root,projectId,pool,call,actors:{owner}}=f
  const storage=new S3StorageAdapter({endpoint:'http://127.0.0.1:9000',region:'us-east-1',bucket,
    accessKeyId:'forge-local-s3',secretAccessKey:'forge-local-only-secret',forcePathStyle:true,allowedOrigins:['http://localhost']})
  const materialId=randomUUID(),key=`projects/${projectId}/canvas/${materialId}`
  t.after(async()=>{try{await storage.delete(key)}finally{storage.close();await f.close()}})
  const image=await sharp({create:{width:4,height:3,channels:3,background:'red'}}).png().toBuffer()
  const uri=`forge-material:///${materialId}`,mediaType='image/png',sha256=mediaSha(image)
  await storage.putObject(key,image,mediaType)
  await pool.query('INSERT INTO material_metadata(id,project_id,material_id,uri,storage_key,sha256,size_bytes,payload) VALUES($1,$2,$1,$3,$4,$5,$6,$7)',
    [materialId,projectId,uri,key,sha256,image.length,{materialId,projectId,uri,mediaType,sha256,sizeBytes:image.length,storageState:'verified'}])
  const base=root+'/workflows/output-cards'
  const document=(await call(owner,root+'/canvases','POST',{})).data
  const canvasPath=root+'/canvases/'+document.id
  const shared={projectId,documentId:document.id,position:{x:0,y:0},size:{width:120,height:120},references:[],source:{kind:'task',taskId:randomUUID(),taskRunId:randomUUID()},revision:1}
  const text='原始画布文本\n第二行'
  const picture={...shared,id:randomUUID(),kind:'image',content:{name:'生成节点',result:true,material:{id:materialId,uri,mediaType,mock:false}}}
  const note={...shared,id:randomUUID(),kind:'text',content:{name:'生成节点',result:true,text}}
  const changed=await call(owner,canvasPath,'PATCH',{expectedRevision:document.revision,upsert:[picture,note],deleteIds:[]})
  assert.equal(changed.status,200,JSON.stringify(changed.error))
  const selected={canvasId:document.id,expectedCanvasRevision:changed.data.document.revision,objectIds:[picture.id,note.id]}
  assert.equal((await call(owner,base+'/canvas-items','POST',{...selected,expectedCanvasRevision:1,name:'Stale'})).status,409)
  const create=await call(owner,base+'/canvas-items','POST',{...selected,name:'Canvas selection',objectIds:[picture.id]})
  assert.equal(create.status,201,JSON.stringify(create.error))
  const card=base+'/'+create.data.id
  const audit=await call(owner,card+'/canvas-items','POST',{...selected,objectIds:[note.id]})
  assert.equal(audit.data.items.length,2)
  assert.deepEqual(audit.data.items[0],create.data.items[0])
  const [imageRef,textRef]=audit.data.items
  const sorted=await call(owner,card+'/draft','PATCH',{expectedDraftRevision:audit.data.draftRevision,items:[textRef,imageRef]})
  const confirmed=await call(owner,card+'/versions','POST',{expectedDraftRevision:sorted.data.draftRevision})
  assert.equal(confirmed.status,201,JSON.stringify(confirmed.error))
  assert.deepEqual(confirmed.data.items.map(item=>item.outputId),[textRef.outputId,imageRef.outputId])
  const removed=await call(owner,card+'/draft','PATCH',{expectedDraftRevision:sorted.data.draftRevision,items:[imageRef]})
  assert.equal(removed.status,200)
  const replacement=await call(owner,canvasPath,'PATCH',{
    expectedRevision:selected.expectedCanvasRevision,
    upsert:[{...note,content:{...note.content,text:'替换后的文本'}}],deleteIds:[picture.id],
  })
  assert.equal(replacement.status,200)
  const textHistory=card+'/versions/1/items/'+textRef.outputId+'/content'
  assert.equal((await call(owner,textHistory)).data.value,text)
  assert.equal((await call(owner,canvasPath,'PATCH',{
    expectedRevision:replacement.data.document.revision,upsert:[],deleteIds:[note.id],
  })).status,200)
  assert.equal((await call(owner,root+'/storage/materials/'+materialId,'DELETE',{})).error.code,'MATERIAL_REFERENCED')
  const version=card+'/versions/1'
  assert.equal((await call(owner,version+'/items/'+textRef.outputId+'/content')).data.value,text)
  const preview=await call(owner,version+'/items/'+imageRef.outputId+'/content')
  assert.equal(preview.status,200)
  assert.deepEqual(Buffer.from(preview.data.content,'base64'),image)
  for(const [ref,expected] of [[imageRef,image],[textRef,Buffer.from(text)]]){
    const response=await fetch(f.base+version+'/items/'+ref.outputId+'/download',{headers:{cookie:owner.cookie}})
    assert.equal(response.status,200)
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),expected)
  }
  const zip=await fetch(f.base+version+`/zip?outputId=${imageRef.outputId}&outputId=${textRef.outputId}`,{headers:{cookie:owner.cookie}})
  assert.equal(zip.status,200)
  const archive=Buffer.from(await zip.arrayBuffer()),entries=[]
  for(let offset=0;archive.readUInt32LE(offset)===0x04034b50;){
    const start=offset+30+archive.readUInt16LE(offset+26)+archive.readUInt16LE(offset+28)
    offset=start+archive.readUInt32LE(offset+18)
    entries.push(archive.subarray(start,offset))
  }
  assert.deepEqual(entries,[Buffer.from(text),image])
})

import assert from 'node:assert/strict'
import test from 'node:test'
import {randomUUID} from 'node:crypto'
import {executionFixture} from './lib/p09-c02-03-fixture.mjs'
import {resolveCardExport,buildCardDownload} from '../server/src/modules/workflow-runtime/output-card-export.ts'

test('Canvas capture and confirmed Card exports preserve stored byte identity through real PG and HTTP',async t=>{
 const f=await executionFixture()
 t.after(()=>f.close())
 const {pool,root,projectId,call,actors:{owner}}=f
 const binary=Buffer.from([0,255,128,1]),imageSha='6509423fd9da5c225d2f8619ffae394b40f9f7686fee55a38c54b1424ac65f46'
 const text='abc',textSha='ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
 const textId=randomUUID(),imageId=randomUUID()
 for(const [id,sha,bytes,mime] of [[textId,textSha,Buffer.from(text),'text/plain'],[imageId,imageSha,binary,'image/png']]){
  const uri=`forge-material:///${id}`
  await pool.query('INSERT INTO material_metadata(id,project_id,material_id,uri,storage_key,sha256,size_bytes,payload) VALUES($1,$2,$1,$3,$4,$5,$6,$7)',
   [id,projectId,uri,`fixture/${id}`,sha,bytes.length,{projectId,materialId:id,uri,mediaType:mime,sizeBytes:bytes.length,sha256:sha,storageState:'verified',...(mime==='text/plain'?{content:text}:{})}])
 }
 const document=(await call(owner,root+'/canvases','POST',{})).data
 const common={projectId,documentId:document.id,position:{x:0,y:0},size:{width:100,height:100},references:[],source:{kind:'manual'},revision:1}
 const note={...common,id:randomUUID(),kind:'text',content:{name:'Frozen text',text,material:{id:textId,uri:`forge-material:///${textId}`,mediaType:'text/plain',mock:false}}}
 const image={...common,id:randomUUID(),kind:'image',content:{name:'Frozen image',material:{id:imageId,uri:`forge-material:///${imageId}`,mediaType:'image/png',mock:false}}}
 const patched=await call(owner,root+'/canvases/'+document.id,'PATCH',{expectedRevision:document.revision,upsert:[note,image],deleteIds:[]})
 assert.equal(patched.status,200,JSON.stringify(patched.error))
 const selected={canvasId:document.id,expectedCanvasRevision:patched.data.document.revision,objectIds:[note.id,image.id],name:'Frozen identity'}
 const path=root+'/workflows/output-cards'
 const created=await call(owner,path+'/canvas-items','POST',selected)
 assert.equal(created.status,201,JSON.stringify(created.error))
 const confirmed=await call(owner,path+'/'+created.data.id+'/versions','POST',{expectedDraftRevision:created.data.draftRevision})
 assert.equal(confirmed.status,201,JSON.stringify(confirmed.error))
 const refs=confirmed.data.items.map(({executionId,outputId})=>({executionId,outputId}))
 const stored=(await pool.query('SELECT media_type,inline_text,sha256,size_bytes FROM workflow_output_card_canvas_sources WHERE project_id=$1 ORDER BY media_type DESC',[projectId])).rows
 assert.deepEqual(stored.map(x=>[x.sha256,Number(x.size_bytes)]),[[textSha,3],[imageSha,4]])
 const sources=await resolveCardExport(pool,projectId,refs)
 const storage={readObject:async(key,max)=>{assert.equal(key,`fixture/${imageId}`);assert.equal(max,4);return binary}}
 const textDownload=await buildCardDownload([sources[0]],null,storage)
 assert.equal(textDownload.bytes.toString(),text)
 assert.equal(textDownload.headers['x-forge-sha256'],textSha)
 const imageDownload=await buildCardDownload([sources[1]],null,storage)
 assert.deepEqual(imageDownload.bytes,binary)
 assert.equal(imageDownload.headers['x-forge-sha256'],imageSha)
 const archive=await buildCardDownload(sources,'Frozen selection',storage)
 const entries=[]
 for(let offset=0;archive.bytes.readUInt32LE(offset)===0x04034b50;){
  const start=offset+30+archive.bytes.readUInt16LE(offset+26)+archive.bytes.readUInt16LE(offset+28)
  offset=start+archive.bytes.readUInt32LE(offset+18);entries.push(archive.bytes.subarray(start,offset))
 }
 assert.deepEqual(entries,[Buffer.from(text),binary])
 for(const corrupt of [Buffer.from([0,255,128,2]),binary.subarray(0,3)])
  await assert.rejects(buildCardDownload([sources[1]],null,{readObject:async()=>corrupt}),{code:'OUTPUT_UNAVAILABLE',status:409})
 // An updated canvas revision must not make a stored Material's different bytes admissible.
 await pool.query("UPDATE material_metadata SET sha256=repeat('0',64) WHERE project_id=$1 AND material_id=$2",[projectId,textId])
 const before=(await pool.query('SELECT count(*)::int n FROM workflow_output_card_canvas_sources WHERE project_id=$1',[projectId])).rows[0].n
 const denied=await call(owner,path+'/canvas-items','POST',{...selected,name:'Tampered text'})
 assert.equal(denied.status,422,JSON.stringify(denied.error))
 assert.equal(denied.error.code,'CANVAS_OUTPUT_UNAVAILABLE')
 assert.equal((await pool.query('SELECT count(*)::int n FROM workflow_output_card_canvas_sources WHERE project_id=$1',[projectId])).rows[0].n,before)
 const stale=await call(owner,path+'/canvas-items','POST',{...selected,expectedCanvasRevision:1})
 assert.equal(stale.status,409)
 assert.equal(stale.error.code,'CANVAS_REVISION_CONFLICT')
})

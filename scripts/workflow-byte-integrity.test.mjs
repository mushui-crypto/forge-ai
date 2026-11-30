import assert from 'node:assert/strict'
import test from 'node:test'
import {byteSha256} from '../server/src/shared/byte-sha256.ts'
import {buildCardDownload,previewCanvasOutput} from '../server/src/modules/workflow-runtime/output-card-export.ts'
import {readAssetImage} from '../server/src/modules/workflow-runtime/asset-image-source.ts'
import {outputDigest} from '../server/src/modules/workflow-runtime/outputs.ts'

const binary=Uint8Array.from([0,255,128,1])
const binarySha='6509423fd9da5c225d2f8619ffae394b40f9f7686fee55a38c54b1424ac65f46'
const source={executionId:null,outputId:'frozen-image',simulation:false,mime:'image/png',size:4,key:'fixture/image',sha:binarySha}
const image={key:source.key,size:4,mediaType:'image/png',ref:{kind:'material',materialId:'fixture',sha256:binarySha}}

test('Workflow byte digest preserves known vectors, view bounds and binary identity',()=>{
 for(const [bytes,expected] of [
  [new Uint8Array(),'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
  [Buffer.from('abc'),'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
  [Buffer.from('画布\ntext'),'cd4a5986bd68cfd9a2d68413c6a2da00fb15df34aa3df0e519c15ce0f1a8d192'],
  [binary,binarySha],
  [Uint8Array.from([99,...binary,98]).subarray(1,5),binarySha],
 ])assert.equal(byteSha256(bytes),expected)
 assert.notEqual(byteSha256(Buffer.from('abc')),outputDigest('abc'),'canonical JSON digest includes quotes; it is a different contract')
 assert.deepEqual(binary,Uint8Array.from([0,255,128,1]))
})

test('Card content and download retain bytes, digest header, simulation and corruption rejection',async()=>{
 let reads=0
 const storage={readObject:async(key,max)=>{assert.equal(key,source.key);assert.equal(max,4);reads++;return binary}}
 const download=await buildCardDownload([source],null,storage)
 assert.deepEqual(download.bytes,Buffer.from(binary))
 assert.equal(download.headers['x-forge-sha256'],binarySha)
 assert.equal(download.headers['content-length'],'4')
 assert.equal(download.headers['x-forge-simulation'],'false')
 const preview=await previewCanvasOutput(source,false,storage)
 assert.deepEqual(Buffer.from(preview.content,'base64'),Buffer.from(binary))
 assert.equal(reads,2)
 for(const corrupt of [Uint8Array.from([0,255,128,2]),binary.subarray(0,3)]){
  const bad={readObject:async()=>corrupt}
  await assert.rejects(buildCardDownload([source],null,bad),{code:'OUTPUT_UNAVAILABLE',status:409})
  await assert.rejects(previewCanvasOutput(source,false,bad),{code:'OUTPUT_UNAVAILABLE',status:409})
 }
 const text=Buffer.from('abc')
 const textDownload=await buildCardDownload([{...source,outputId:'text',mime:'text/plain',size:3,text,simulation:true}],null)
 assert.equal(textDownload.headers['x-forge-sha256'],'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
 assert.equal(textDownload.headers['x-forge-simulation'],'true')
 assert.deepEqual(textDownload.bytes,text)
})

test('Fixed Asset image reader retains digest, byte length, cancellation and error contracts',async()=>{
 const signal=new AbortController().signal
 assert.deepEqual(await readAssetImage({readObject:async()=>binary},image,signal),{bytes:binary,mediaType:'image/png'})
 for(const bytes of [Uint8Array.from([0,255,128,2]),binary.subarray(0,3)])
  await assert.rejects(readAssetImage({readObject:async()=>bytes},image,signal),{classification:'input_validation'})
 const abort=new AbortController();abort.abort()
 await assert.rejects(readAssetImage({readObject:async()=>binary},image,abort.signal),{classification:'cancelled'})
 await assert.rejects(readAssetImage(undefined,image,signal),{classification:'executor_unavailable'})
})

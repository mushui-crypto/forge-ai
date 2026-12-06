import assert from 'node:assert/strict'
import test from 'node:test'
import {loadFrozenBusinessApiHandler} from './lib/frozen-business-router.mjs'
import {createBusinessApiHandler, BusinessApiError} from '../server/src/api/business-router.ts'
import {BusinessApiError as LeafError} from '../server/src/api/business-error.ts'
import {ServerModeService} from '../server/src/modules/server-mode/service.ts'
import {StorageService, StorageError} from '../server/src/modules/storage/service.ts'
import {handleProjectResources} from '../server/src/api/resource-handler.ts'
import {encodeKeysetCursor} from '../server/src/shared/keyset-cursor.ts'

const createFrozenBusinessApiHandler=await loadFrozenBusinessApiHandler('resource')

const config={environment:'test',corsOrigins:new Set(['http://localhost']),sessionTtlSeconds:3600,sessionIdleSeconds:1800,registrationEnabled:true,loginFailureLimit:5,loginFailureWindowSeconds:60}
const root='/api/v1/projects/project',page={items:[{id:'asset'}],nextCursor:null,hasMore:false}
const material={materialId:'material',uri:'material:material',mediaType:'image/png',actual:{width:1,height:1}}
const created={asset:{id:'asset',revision:2},version:{id:'version'}}
const canvas={document:{revision:3},objects:[
  {id:'group',content:{characterPreview:{output_asset_id:'asset',candidates:{front:[{version_id:'version',direction:'front',direction_material_id:'material'}]}}}},
  {id:'child',content:{parentId:'group',characterDirection:'front'}},
]}
const createBody={name:'Asset',materialId:'material',specification:{usage:'game',visualStyle:'ink',target:{width:null,height:null,format:null,engine:null},constraints:[],referenceAssetIds:[]}}
const appendBody={expectedRevision:1,materialId:'material',changeNote:'new'}
const selection={expectedRevision:1,canvasId:'canvas',groupId:'group',direction:'front'}
const rows=[
  ['GET','assets/summary'],['GET','assets'],['POST','assets',createBody],['GET','assets/asset'],
  ['POST','assets/asset/versions',appendBody],['POST','assets/asset/versions/material-set',{...appendBody,materialIds:['material','other']}],
  ['GET','assets/asset/versions'],['POST','assets/asset/versions/version/select',selection],['GET','assets/asset/history'],
  ['GET','assets/asset/versions/version'],['PATCH','assets/asset',{expectedRevision:1}],['DELETE','assets/asset',{expectedRevision:1}],
  ['POST','assets/asset/restore',{expectedRevision:1}],['GET','assets/asset/versions/version/materials'],['POST','assets/asset/versions/version/materials',{materialId:'material'}],
  ['POST','storage/uploads',{fileName:'a.png',mediaType:'image/png',sizeBytes:8}],['GET','storage/uploads'],
  ['POST','storage/uploads/upload/retry'],['POST','storage/uploads/upload/complete'],['DELETE','storage/uploads/upload'],['POST','storage/uploads/upload/cleanup'],
  ['GET','storage/materials'],['GET','storage/materials/material'],['GET','storage/materials/material/download'],['GET','storage/materials/material/preview'],['DELETE','storage/materials/material'],
]

test('exact base and extracted handler preserve response, query, transaction and audit order',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1800000000000})
  let trace=[],scenario={},active=0,connectionId=0,comparisons=0
  const clientId=new WeakMap()
  const query=async(id,sql,params)=>{
    trace.push(['query',id,sql,params])
    if(scenario.queryFailure&&sql.includes(scenario.queryFailure))throw Error('query unavailable')
    if(sql.startsWith('SELECT * FROM command_receipts'))return {rows:scenario.receipt?[scenario.receipt]:[],rowCount:scenario.receipt?1:0}
    if(sql.includes('SELECT m.role'))return {rows:scenario.denied?[]:[{role:scenario.role??'owner'}],rowCount:scenario.denied?0:1}
    if(sql.startsWith('SELECT 1 FROM')&&scenario.foreign)return {rows:[],rowCount:0}
    return {rows:[{}],rowCount:1}
  }
  const pool={query:(...args)=>{assert.equal(active,0,'read must not borrow pool while holding its client');return query('pool',...args)},connect:async()=>{
    assert.equal(active,0,'no nested borrow');active++;const id=++connectionId
    const client={query:(...args)=>query(id,...args),release:()=>{trace.push(['release',id]);active--}}
    clientId.set(client,id);trace.push(['connect',id]);return client
  }}
  const identity={authenticate:async token=>{trace.push(['authenticate',token]);return scenario.noSession?null:{id:'session',userId:'user',user:{email:'fixture@example.test'}}},verifyCsrf:()=>!scenario.badCsrf,lockActiveSession:async(client)=>{trace.push(['session-lock',clientId.get(client)]);if(scenario.expired)throw new StorageError(401,'UNAUTHENTICATED','expired')}}
  const provider={delete:async key=>{trace.push(['delete-object',key]);if(scenario.deleteFailure)throw Error('object unavailable')}}
  const stub=(target,name,value)=>t.mock.method(target,name,async function(...args){
    trace.push([name,...args.map(arg=>clientId.has(arg)?{client:clientId.get(arg)}:arg)])
    if(scenario.fail===name||scenario.failures?.[name])throw new StorageError(scenario.failures?.[name]??scenario.failureStatus??503,'FIXTURE_FAILURE',name,true)
    if(name==='beginComplete'&&scenario.replay)return {existing:material}
    if(name==='createUpload'&&scenario.replay)return {...value,material}
    if(name==='applyCanvas'&&scenario.canvasConflict)throw new StorageError(409,'CONFLICT','canvas stale')
    if(name==='updateAssetMetadata'&&scenario.undefinedResult)return undefined
    return structuredClone(value)
  })
  for(const [name,value] of Object.entries({projectAssetSummary:{total:1},listActiveAssetPage:page,listWorkspaceAssetPage:page,listRecentWorkspaceAssets:page.items,asset:{...created,versions:[created.version]},assetVersion:created.version,createAsset:created,appendAssetVersion:created,selectAssetVersion:created,updateAssetMetadata:{id:'asset'},setAssetDeleted:{id:'asset'},canvas,applyCanvas:{document:{revision:4}}}))stub(ServerModeService.prototype,name,value)
  for(const [name,value] of Object.entries({get:{material},linkVersion:{material},createUpload:{session:{id:'upload',expires_at:'later',declared_media_type:'image/png'}},createUploadUrl:'https://signed.invalid/upload',listUploads:[],retryUploadUrl:{url:'retry'},beginComplete:{row:{staging_key:'staging',final_key:'final'}},verifyAndPromote:{ok:true},finishComplete:material,finishCleanup:undefined,cancelUpload:'staging\nfinal',beginCleanup:{keys:['staging','final']},listMaterialsPage:page,signedUrl:{url:'https://signed.invalid/file',expiresIn:180},imageResource:{state:'pending'},beginDelete:{storageKey:'original',derivativeStorageKeys:['preview','thumbnail'],jobId:'job'},finishDelete:undefined,failDelete:undefined}))stub(StorageService.prototype,name,value)
  stub(StorageService,'versionMaterials',[material])
  const handlers=[createFrozenBusinessApiHandler(pool,identity,config,undefined,undefined,undefined,false,provider),createBusinessApiHandler(pool,identity,config,undefined,undefined,undefined,false,provider)]
  const storageKeys=['FORGE_S3_ENDPOINT','FORGE_S3_BUCKET','FORGE_S3_ACCESS_KEY_ID','FORGE_S3_SECRET_ACCESS_KEY']
  const savedStorage=storageKeys.map(key=>process.env[key])
  let unconfigured
  try{
    for(const key of storageKeys)delete process.env[key]
    unconfigured=[createFrozenBusinessApiHandler(pool,identity,config),createBusinessApiHandler(pool,identity,config)]
  }finally{storageKeys.forEach((key,index)=>{if(savedStorage[index]===undefined)delete process.env[key];else process.env[key]=savedStorage[index]})}
  const normalize=value=>JSON.parse(JSON.stringify(value,(_key,item)=>item instanceof Error?{name:item.name,message:item.message,status:item.status,code:item.code,retryable:item.retryable,retryAfterSeconds:item.retryAfterSeconds}:typeof item==='string'?item.replace(/[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}/g,'<uuid>'):item))
  const compare=async(method,target,body={},options={})=>{
    comparisons++
    scenario=options
    const path=target.startsWith('/api/')?target:`${root}/${target.split('?')[0]}`
    const url=target.startsWith('/api/')?target:`${root}/${target}`
    const samples=[]
    for(const handler of options.noStorage?unconfigured:handlers){
      trace=[];connectionId=0
      const headers={cookie:'forge_session=token; forge_csrf=csrf',origin:'http://localhost','x-csrf-token':'csrf',...(!options.noKey?{'idempotency-key':options.key??'frozen-key'}:{})}
      const response=await handler({method,url,headers},path.split('?')[0],structuredClone(body),'request')
      assert.equal(active,0)
      samples.push(normalize({response,trace}))
    }
    assert.deepEqual(samples[1],samples[0],`${method} ${target} ${JSON.stringify(options)}`)
    return samples[1]
  }
  for(const [method,path,body] of rows){
    const sample=await compare(method,path,body)
    assert.ok(sample.response.status<400,`${method} ${path}: ${JSON.stringify(sample.response)}`)
  }
  // Full method/tail matrix also freezes old broad detail GET matches and library non-GET behavior.
  for(const [,path] of rows)for(const method of ['GET','POST','PATCH','PUT','DELETE','HEAD','OPTIONS']){
    await compare(method,path)
    await compare(method,path+'/extra')
  }
  for(const path of ['/api/v1/library/assets','/api/v1/library/assets/recent'])for(const method of ['GET','POST','PATCH','PUT','DELETE','HEAD','OPTIONS'])for(const options of [{},{noKey:true},{badCsrf:true},{noSession:true}])await compare(method,path,{},options)
  for(const path of ['assets','storage/materials','/api/v1/library/assets'])for(const suffix of ['', '?limit=1','?limit=50','?limit=0','?limit=51','?limit=01','?limit=','?cursor=','?cursor=broken','?paged=0&limit=1','?q=%20robot%20','?q='+ 'x'.repeat(121),'?cursor=broken&limit=0&q='+ 'x'.repeat(121),'?projectId=other'])await compare('GET',path+suffix)
  for(const path of ['assets','storage/materials','/api/v1/library/assets'])await compare('GET',path+'?cursor='+encodeKeysetCursor({sortAt:'2026-11-29T00:00:00.000Z',id:'asset'})+'&limit=1&q=robot')
  assert.ok((await compare('GET','assets')).response.data.assets)
  assert.equal((await compare('GET','assets?limit=1')).response.data.assets,undefined)
  assert.ok((await compare('GET','assets?paged=0&limit=1')).response.data.assets)
  assert.ok((await compare('GET','storage/materials')).response.data.materials)
  assert.equal((await compare('GET','storage/materials?limit=1')).response.data.materials,undefined)
  for(const variant of ['thumbnail','preview','original','bad',''])await compare('GET','storage/materials/material/preview?variant='+variant)
  for(const path of ['assets/%','assets/%ZZ','assets/%E0%A4%A','assets/%2F','assets//asset/','storage/nope','storage/uploads/upload','assets/asset/versions/version/unknown','/api/v1/library/assets/extra','/api/v1/nope'])await compare('GET',path)
  for(const [method,path,body] of rows)for(const options of [{noKey:true},{badCsrf:true},{noSession:true},{denied:true},{foreign:true},{role:'viewer'},{role:'admin'},{expired:true}])await compare(method,path,body,options)
  const complete=options=>compare('POST','storage/uploads/upload/complete',{},options)
  const first=await complete({});assert.equal(first.response.status,201)
  assert.equal(first.trace.filter(item=>item[0]==='query'&&item[2]==='COMMIT').length,3)
  assert.equal((await complete({replay:true})).response.status,200)
  for(const fail of ['beginComplete','verifyAndPromote','finishComplete','finishCleanup','cancelUpload'])for(const failureStatus of [404,422,503])await complete({fail,failureStatus})
  assert.equal((await complete({deleteFailure:true})).response.status,201,'cleanup failure cannot replace committed metadata')
  assert.equal((await complete({failures:{verifyAndPromote:422,cancelUpload:503},deleteFailure:true})).response.error.message,'verifyAndPromote')
  assert.equal((await compare('POST','storage/uploads',{}, {replay:true})).response.status,200)
  for(const fail of ['beginDelete','finishDelete','failDelete'])await compare('DELETE','storage/materials/material',{}, {fail})
  assert.equal((await compare('DELETE','storage/materials/material',{}, {deleteFailure:true})).response.error.code,'DELETE_PENDING')
  assert.equal((await compare('DELETE','storage/materials/material',{}, {failures:{finishDelete:503,failDelete:503}})).response.error.code,'DELETE_PENDING')
  for(const path of ['storage/uploads/upload','storage/uploads/upload/cleanup'])await compare(path.endsWith('cleanup')?'POST':'DELETE',path,{}, {deleteFailure:true})
  const conflict=await compare('POST','assets/asset/versions/version/select',selection,{canvasConflict:true})
  assert.equal(conflict.response.status,409)
  assert.ok(conflict.trace.some(item=>item[0]==='selectAssetVersion'))
  assert.ok(conflict.trace.some(item=>item[0]==='query'&&item[2]==='ROLLBACK'))
  assert.equal((await compare('PATCH','assets/asset',{}, {undefinedResult:true})).response.status,200)
  for(const [method,path,body] of [['POST','assets',createBody],['POST','assets/asset/versions',appendBody]]){
    const fresh=await compare(method,path,body)
    const receipt=fresh.trace.find(item=>item[0]==='query'&&item[2].startsWith('INSERT INTO command_receipts'))[3]
    const prior={payload_hash:receipt[6],result_snapshot:{replayed:true}}
    assert.deepEqual((await compare(method,path,body,{receipt:prior})).response.data,{replayed:true})
    assert.equal((await compare(method,path,body,{receipt:{...prior,payload_hash:'different'}})).response.error.code,'IDEMPOTENCY_CONFLICT')
    for(const key of ['short','x'.repeat(8),'x'.repeat(160),'x'.repeat(161),['array-key']])await compare(method,path,body,{key})
    for(const queryFailure of ['SELECT m.role','INSERT INTO command_receipts','INSERT INTO security_audit_events'])await compare(method,path,body,{queryFailure})
  }
  await compare(undefined,'assets')
  for(const [method,path,body] of rows)await compare(method,path,body,{noStorage:true})
  t.diagnostic(`${comparisons} old/new request pairs compare exact response and ordered query, transaction, audit and service/storage calls.`)
})

test('matched result distinguishes legitimate undefined and shared error identity stays public',async()=>{
  assert.equal(BusinessApiError,LeafError)
  const request={request:{headers:{}},path:'/',method:'PATCH',tail:['assets','asset'],body:{},projectId:'project',actor:{userId:'user'}}
  const result=await handleProjectResources(request,{write:async()=>undefined})
  assert.deepEqual(result,{matched:true,status:200,data:undefined})
  assert.deepEqual(await handleProjectResources({...request,tail:['other']},{}),{matched:false})
})

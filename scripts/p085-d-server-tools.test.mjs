import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'

try{process.loadEnvFile(new URL('../.env.postgres',import.meta.url))}catch{/* optional local integration config */}
const connectionString=process.env.DATABASE_URL_TEST,origin='http://127.0.0.1:4173'
const apiConfig={host:'127.0.0.1',port:0,environment:'test',corsOrigins:new Set([origin]),maxBodyBytes:64*1024,apiOnly:true,sessionTtlSeconds:3600,sessionIdleSeconds:1800,loginFailureLimit:5,loginFailureWindowSeconds:60,registrationEnabled:true}
const jar=response=>response.headers.getSetCookie().map(value=>value.split(';',1)[0]).join('; ')

test('P08.5-D versioned Server Tool extensions use authorized Project Domain Services and real RustFS Materials',{skip:!connectionString},async t=>{
  process.env.FORGE_S3_ENDPOINT='http://127.0.0.1:9000';process.env.FORGE_S3_REGION='us-east-1';process.env.FORGE_S3_BUCKET='forge-p085d-server-tools';process.env.FORGE_S3_ACCESS_KEY_ID='forge-local-s3';process.env.FORGE_S3_SECRET_ACCESS_KEY='forge-local-only-secret';process.env.FORGE_S3_FORCE_PATH_STYLE='true'
  const {createPostgresPool,migratePostgres,createPostgresRepositories,withTransaction}=await import('../server/src/persistence/postgres.ts')
  const {createForgeServer}=await import('../server/src/index.ts'),{IdentityService}=await import('../server/src/modules/identity/service.ts')
  const {ServerModeService}=await import('../server/src/modules/server-mode/service.ts'),{StorageService}=await import('../server/src/modules/storage/service.ts')
  const {S3StorageAdapter}=await import('../server/src/modules/storage/provider.ts'),{AuthorizationService}=await import('../server/src/modules/authorization/service.ts')
  const {ServerToolRegistry}=await import('../server/src/modules/agent-runtime/tool-registry.ts')
  const pool=createPostgresPool(connectionString,{max:8}),provider=new S3StorageAdapter({endpoint:process.env.FORGE_S3_ENDPOINT,region:'us-east-1',bucket:process.env.FORGE_S3_BUCKET,accessKeyId:process.env.FORGE_S3_ACCESS_KEY_ID,secretAccessKey:process.env.FORGE_S3_SECRET_ACCESS_KEY,forcePathStyle:true,allowedOrigins:[origin]})
  t.after(async()=>{provider.close();await pool.end()});await migratePostgres(pool);await provider.ensureBucket()
  const server=createForgeServer(apiConfig,pool);await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});t.after(()=>new Promise(resolve=>server.close(resolve)))
  const base=`http://127.0.0.1:${server.address().port}`
  const request=(path,{method='GET',body,cookie,csrf,key=randomUUID()}={})=>fetch(`${base}${path}`,{method,headers:{origin,'content-type':'application/json',...(cookie?{cookie}:{}),...(csrf?{'x-csrf-token':csrf}:{}),...(method==='GET'?{}:{'Idempotency-Key':key})},...(body===undefined?{}:{body:JSON.stringify(body)})})
  const register=async(name)=>{const response=await request('/api/v1/auth/register',{method:'POST',body:{email:`${name.toLowerCase().replace(/[^a-z0-9]+/g,'-')}-${randomUUID()}@forge.example`,password:'Forge-D-Server-Tools-Integration-42!',displayName:name}});assert.equal(response.status,201,await response.clone().text());return{cookie:jar(response),csrf:(await response.json()).data.csrfToken}}
  const actor=await register('D Tool Owner'),other=await register('D Tool Other')
  const created=await request('/api/v1/projects',{method:'POST',body:{name:'D Server Tool Project'},cookie:actor.cookie,csrf:actor.csrf});assert.equal(created.status,201);const project=(await created.json()).data.project,path=`/api/v1/projects/${project.id}`
  const otherCreated=await request('/api/v1/projects',{method:'POST',body:{name:'D Other Project'},cookie:other.cookie,csrf:other.csrf});assert.equal(otherCreated.status,201);const otherProject=(await otherCreated.json()).data.project
  const storage=new StorageService(provider,pool),registry=new ServerToolRegistry(new AuthorizationService(),storage),taskId=randomUUID(),taskRunId=randomUUID(),scope={projectId:project.id,taskId,taskRunId,actorId:(await pool.query('SELECT user_id FROM project_memberships WHERE project_id=$1',[project.id])).rows[0].user_id,idempotencyKey:'integration-tool'}
  const storeMaterial=async(name)=>withTransaction(pool,async({client})=>storage.saveGenerated(client,{projectId:project.id,fileName:`${name}.png`,mediaType:'image/png',bytes:Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),source:{taskId,taskRunId,tool:'test.fixture',serverToolSchemaVersion:1}}))
  const materials=[await storeMaterial('tool-source-one'),await storeMaterial('tool-source-two'),await storeMaterial('tool-source-three')]
  for(const material of materials)await storage.markGeneratedCommitted(project.id,material.materialId)
  const canvas=await withTransaction(pool,async({client})=>{const service=new ServerModeService(createPostgresRepositories(pool,{client})),document=await service.createCanvas(project.id),object={id:randomUUID(),projectId:project.id,documentId:document.id,kind:'text',position:{x:10,y:20},size:{width:120,height:40},content:{text:'Before'},references:[],source:{kind:'task',taskId,taskRunId},revision:1};await service.applyCanvas(project.id,document.id,document.revision,{upsert:[object],deleteIds:[]});return{document,object}})
  const definition=await withTransaction(pool,async({client})=>new ServerModeService(createPostgresRepositories(pool,{client})).saveWorkflowDefinition(project.id,{name:'Agent-readable Workflow',nodes:[{id:'n1',type:'review',parameters:{}}],edges:[]}))
  const execute=(tool,parameters,runScope=scope)=>withTransaction(pool,async({client})=>registry.execute({tool,parameters,scope:runScope,client,service:new ServerModeService(createPostgresRepositories(pool,{client}))}))

  const definitions=await execute('workflow.query',{resource:'definitions',id:null});assert.ok(definitions.some(item=>item.id===definition.id));assert.equal((await execute('workflow.query',{resource:'definitions',id:definition.id}))[0].nodeCount,1)
  let listed;try{listed=await execute('material.query',{materialId:null})}catch(error){throw new Error(`material.query integration failure: ${error.cause?.code??'unknown'} ${error.cause?.message??error.message}`)}assert.equal(listed.length,3);assert.ok(listed.every(item=>!('storageKey'in item)&&!('uri'in item)))
  assert.equal((await execute('material.query',{materialId:materials[0].materialId}))[0].sha256,materials[0].sha256)
  const executions=await execute('workflow.query',{resource:'executions',id:null});assert.deepEqual(executions,[])
  const updated=await execute('canvas_object.update',{documentId:canvas.document.id,objectId:canvas.object.id,text:'After',x:null,y:35,width:180,height:null});assert.equal(updated.id,canvas.object.id)
  const persistedCanvas=await withTransaction(pool,async({client})=>new ServerModeService(createPostgresRepositories(pool,{client})).canvas(project.id,canvas.document.id));assert.equal(persistedCanvas.objects[0].content.text,'After');assert.equal(persistedCanvas.objects[0].position.y,35);assert.equal(persistedCanvas.objects[0].size.width,180)
  const asset=await execute('asset.create',{name:'Tool-created Asset',type:'concept',description:'Server Tool Registry',tags:['runtime'],usage:'concept',visualStyle:'industrial',engine:null,constraints:[],materialId:materials[0].materialId});assert.equal(asset.kind,'asset_version')
  const version=await execute('asset_version.create',{assetId:asset.assetId,materialId:materials[1].materialId,changeNote:'Version via registered tool'});assert.equal(version.assetId,asset.assetId);assert.notEqual(version.versionId,asset.versionId)
  const reference=await execute('material_reference.create',{assetId:asset.assetId,versionId:asset.versionId,materialId:materials[2].materialId});assert.equal(reference.kind,'material_reference')
  const assetDetail=await withTransaction(pool,async({client})=>new ServerModeService(createPostgresRepositories(pool,{client})).asset(project.id,asset.assetId));assert.equal(assetDetail.versions.length,2)
  const refs=await pool.query('SELECT count(*)::int count FROM asset_version_materials WHERE project_id=$1 AND version_id=$2',[project.id,asset.versionId]);assert.equal(refs.rows[0].count,2)

  const otherScope={...scope,projectId:otherProject.id,actorId:(await pool.query('SELECT user_id FROM project_memberships WHERE project_id=$1',[otherProject.id])).rows[0].user_id}
  assert.deepEqual(await execute('material.query',{materialId:materials[0].materialId},otherScope),[])
  assert.deepEqual(await execute('workflow.query',{resource:'definitions',id:definition.id},otherScope),[])
  const foreignCanvas=await withTransaction(pool,async({client})=>new ServerModeService(createPostgresRepositories(pool,{client})).createCanvas(otherProject.id))
  await assert.rejects(execute('canvas_object.update',{documentId:foreignCanvas.id,objectId:canvas.object.id,text:'IDOR',x:null,y:null,width:null,height:null},otherScope))
  await assert.rejects(execute('asset.create',{name:'Foreign',type:'concept',description:'',tags:[],usage:'concept',visualStyle:'industrial',engine:null,constraints:[],materialId:materials[0].materialId},otherScope))
  await assert.rejects(execute('asset_version.create',{assetId:asset.assetId,materialId:materials[1].materialId,changeNote:'cross project'},otherScope))
  await assert.rejects(execute('material_reference.create',{assetId:asset.assetId,versionId:asset.versionId,materialId:materials[2].materialId},otherScope))
  const afterAttack=await withTransaction(pool,async({client})=>new ServerModeService(createPostgresRepositories(pool,{client})).asset(project.id,asset.assetId));assert.equal(afterAttack.versions.length,2)
})

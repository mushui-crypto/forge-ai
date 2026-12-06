// Explicit test-only composition: existing R1 Fake Executor and real API/Worker/PG.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {fork} from 'node:child_process'
import {readFile} from 'node:fs/promises'
import {parseEnv} from 'node:util'
import {setTimeout as delay} from 'node:timers/promises'
import {createPostgresPool,createPostgresRepositories,migratePostgres} from '../../server/src/persistence/postgres.ts'
import {fakeRuntime,origin as defaultOrigin} from './p09-b05-r1-fixture.mjs'
export async function until(fn,label,ms=15000){const end=Date.now()+ms;while(Date.now()<end){const v=await fn();if(v)return v;await delay(25)}throw Error(`Timed out: ${label}`)}
export async function executionFixture({origin=defaultOrigin,localStorage=false,storageEndpoint='http://127.0.0.1:9000',storageBucket,promotionSocket,outputQuota,retainedProjectName,apiManifests,resumeProjectId,inspectExisting=false,productionTaskFixture=false,apiIdentity}={}){
 const ownerPassword=retainedProjectName?process.env.FORGE_RETAINED_OWNER_PASSWORD:randomUUID()
 if(retainedProjectName)assert.ok(ownerPassword,'Set FORGE_RETAINED_OWNER_PASSWORD for the retained fixture owner')
 let env={};try{env=parseEnv(await readFile(new URL('../../.env.postgres',import.meta.url),'utf8'))}catch{}
 const url=new URL(process.env.DATABASE_URL_TEST??env.DATABASE_URL_TEST);assert.ok(['127.0.0.1','localhost'].includes(url.hostname)&&url.port==='54330'&&url.pathname==='/forge_ai_test')
 const admin=createPostgresPool(url.toString(),{max:2}),database=`forge_r1_${randomUUID().replaceAll('-','')}`;if(!retainedProjectName){await admin.query(`CREATE DATABASE "${database}"`);url.pathname='/'+database}
 const databaseUrl=url.toString(),pool=createPostgresPool(databaseUrl,{max:8}),children=[];let base
 const stop=async child=>{if(child.exitCode!==null||child.signalCode!==null)return;child.kill('SIGTERM');await until(()=>child.exitCode!==null||child.signalCode!==null,'child shutdown')}
 const close=async()=>{await Promise.all(children.map(stop));await pool.end();assert.match(database,/^forge_r1_[a-f0-9]{32}$/);if(!retainedProjectName)await admin.query(`DROP DATABASE "${database}"`);await admin.end()}
 try{
 await migratePostgres(pool)
 if(retainedProjectName&&!resumeProjectId)assert.equal((await pool.query("SELECT count(*)::int n FROM projects WHERE payload->>'name'=$1",[retainedProjectName])).rows[0].n,0,'Retained acceptance project already exists; inspect it before proceeding.')
 const launch=async (mode, socket=promotionSocket)=>{
   const child=fork(new URL('./p09-b05-r1-process.mjs',import.meta.url),[],{...(mode==='api'?apiIdentity:{}),env:{PATH:process.env.PATH,NODE_ENV:'test',FORGE_R1_TEST:'1',NODE_NO_WARNINGS:'1',...(socket?{FORGE_PROMOTION_WORKER_SOCKET:socket}:{}),...outputQuota,...(process.env.FORGE_OUTPUT_CGROUP_ROOT?{FORGE_OUTPUT_CGROUP_ROOT:process.env.FORGE_OUTPUT_CGROUP_ROOT}:{}),...(localStorage?{FORGE_S3_ENDPOINT:storageEndpoint,FORGE_S3_BUCKET:storageBucket??database,FORGE_S3_ACCESS_KEY_ID:'forge-local-s3',FORGE_S3_SECRET_ACCESS_KEY:'forge-local-only-secret',FORGE_S3_FORCE_PATH_STYLE:'true'}:{})},execArgv:['--experimental-strip-types'],stdio:['ignore','pipe','pipe','ipc']});children.push(child)
   child.messages=[];child.logs='';child.on('message',m=>child.messages.push(m));for(const stream of [child.stdout,child.stderr])stream.on('data',c=>{child.logs+=c})
   child.send({environment:'test',mode,databaseUrl,origin,apiManifests,productionTaskFixture});const ready=await until(()=>{if(child.messages.some(m=>m.event==='startup.error')||child.exitCode!==null)throw Error(child.logs);return child.messages.find(m=>m.event==='ready')},'test process')
   if(mode==='api')base=`http://127.0.0.1:${ready.port}`;return child
 }
 await launch('api')
 const call=async(actor,path,method='GET',body,key=randomUUID(),signal=AbortSignal.timeout(15000))=>{const response=await fetch(base+path,{method,signal,headers:{origin,'content-type':'application/json',...(actor?{cookie:actor.cookie}:{}),...(method==='GET'?{}:{'x-csrf-token':actor?.csrfToken??'','idempotency-key':key})},...(body===undefined?{}:{body:JSON.stringify(body)})});const envelope=await response.json();return{status:response.status,data:envelope.data,error:envelope.error,headers:response.headers}}
 const actors={}
 let projectId
 if(resumeProjectId){
   const rows=(await pool.query(`SELECT p.id,u.email FROM projects p
     JOIN project_memberships m ON m.project_id=p.id AND m.role='owner' AND m.status='active'
     JOIN identity_users u ON u.id=m.user_id
     WHERE p.id=$1 AND p.payload->>'name'=$2 AND u.email LIKE 'ex-owner-%@example.test'`,[resumeProjectId,retainedProjectName])).rows
   assert.equal(rows.length,1,'Expected retained test project and owner')
   if(!inspectExisting)assert.equal((await pool.query("SELECT count(*)::int n FROM agent_invocations WHERE project_id=$1 AND kind='model'",[resumeProjectId])).rows[0].n,0,'Model dispatch already reserved')
   const r=await call(null,'/api/v1/auth/login','POST',{email:rows[0].email,password:ownerPassword})
   assert.equal(r.status,200,JSON.stringify(r.error))
   actors.owner={...r.data,cookie:r.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')}
   projectId=resumeProjectId
 }else{
 for(const role of ['owner','editor','admin','viewer']){
   const password=role==='owner'?ownerPassword:randomUUID()
   const r=await call(null,'/api/v1/auth/register','POST',{email:`ex-${role}-${randomUUID()}@example.test`,password,displayName:role})
   assert.equal(r.status,201,JSON.stringify(r.error))
   actors[role]={...r.data,cookie:r.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')}
 }
 const p=await call(actors.owner,'/api/v1/projects','POST',{name:retainedProjectName??'Canvas Execution'});assert.equal(p.status,201);projectId=p.data.project.id
 for(const role of ['editor','admin','viewer'])await pool.query("INSERT INTO project_memberships(id,project_id,user_id,role,status) VALUES($1,$2,$3,$4,'active')",[randomUUID(),projectId,actors[role].user.id,role])
 }
 const root=`/api/v1/projects/${projectId}`
 const repos=createPostgresRepositories(pool),{registry,manifest}=fakeRuntime('test')
 async function graph(ids=['A','B','C'],edges=[['A','B','data'],['B','C','dependency'],['C','A','reference']],behavior={}){
  const d={id:randomUUID(),projectId,revision:1,schemaVersion:2,name:'Simulation DAG',createdAt:new Date().toISOString(),nodes:ids.map(id=>({id,type:manifest.typeId,nodeSchemaVersion:1,registryVersion:manifest.registryVersion,parameters:{label:id,...behavior[id]},inputs:manifest.inputs,outputs:manifest.outputs})),edges:edges.map(([from,to,relationType],i)=>({id:`edge-${i}`,relationType,from:{nodeId:from,portId:relationType==='data'?'text':null},to:{nodeId:to,portId:relationType==='data'?'in':null}}))};await repos.workflows.saveDefinition(projectId,d,null,{schemaVersion:2,registry});return d
 }
 async function canvas(d,boundIds=d.nodes.map(n=>n.id),{reuse=false}={}){
  let doc
  if(reuse){
    const result=await call(actors.owner,root+'/canvases','POST',{})
    assert.equal(result.status,201)
    doc=result.data
  }else{
    const at=new Date().toISOString()
    doc={id:randomUUID(),projectId,revision:1,objectIds:[],createdAt:at,updatedAt:at}
    // The product entry point opens the project's primary canvas. These cases need independent documents.
    await pool.query('INSERT INTO canvas_documents(id,project_id,revision,created_at,updated_at,payload) VALUES($1,$2,1,$3,$3,$4)',
      [doc.id,projectId,at,doc])
  }
  const objects=[...boundIds.map((nodeId,i)=>({id:randomUUID(),projectId,documentId:doc.id,kind:'text',position:{x:40+i*230,y:90},size:{width:190,height:100},content:{name:nodeId,text:nodeId,workflowBinding:{workflowDefinitionId:d.id,definitionRevision:d.revision,nodeId,bindingVersion:1}},references:[],source:{kind:'manual'},revision:1})),{id:randomUUID(),projectId,documentId:doc.id,kind:'text',position:{x:40,y:260},size:{width:190,height:80},content:{name:'Free',text:'Free'},references:[],source:{kind:'manual'},revision:1}]
  const revision=doc.revision
  const document={...doc,revision:revision+1,objectIds:objects.map(o=>o.id)}
  await repos.canvases.apply(projectId,document,objects,reuse?doc.objectIds:[],revision)
  return{document,objects,path:`${root}/canvases/${doc.id}/workflow-executions`}
 }
 const body=(d,c,scope={kind:'all',nodeIds:[]})=>({definitionId:d.id,definitionRevision:d.revision,scope,inputs:[],modelOverrides:[],expectedCanvasRevision:c.document.revision})
 return{pool,repos,registry,manifest,get base(){return base},root,projectId,actors,ownerPassword,call,graph,canvas,body,launch,stop,children,close,database}
 }catch(error){await close();throw error}
}

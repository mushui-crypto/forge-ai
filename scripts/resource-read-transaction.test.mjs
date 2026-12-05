import assert from 'node:assert/strict'
import test from 'node:test'
import {randomUUID} from 'node:crypto'
import {createPostgresPool,migratePostgres,createPostgresRepositories} from '../server/src/persistence/postgres.ts'
import {IdentityService} from '../server/src/modules/identity/service.ts'
import {createBusinessApiHandler} from '../server/src/api/business-router.ts'
import {loadFrozenBusinessApiHandler} from './lib/frozen-business-router.mjs'

const createFrozenBusinessApiHandler=await loadFrozenBusinessApiHandler('resource')

test('resource reads match the real base SQL and use one held PostgreSQL connection',{timeout:120000},async t=>{
  if(!process.env.DATABASE_URL_TEST)return t.skip('DATABASE_URL_TEST is required for isolated PostgreSQL resource reads')
  const url=new URL(process.env.DATABASE_URL_TEST)
  assert.ok(['localhost','127.0.0.1'].includes(url.hostname)&&url.port==='54330','isolated local test cluster only')
  const admin=createPostgresPool(url.href,{max:1}),name=`forge_resources_tx_${randomUUID().replaceAll('-','')}`
  let owned=false,setup,pool
  t.after(async()=>{await pool?.end();await setup?.end();try{if(owned)await admin.query(`DROP DATABASE "${name}"`)}finally{await admin.end()}})
  await admin.query(`CREATE DATABASE "${name}"`);owned=true;url.pathname=`/${name}`
  setup=createPostgresPool(url.href);await migratePostgres(setup)
  const config={environment:'test',corsOrigins:new Set(['http://localhost']),sessionTtlSeconds:3600,sessionIdleSeconds:1800,loginFailureLimit:5,loginFailureWindowSeconds:60,registrationEnabled:true}
  const issued=await new IdentityService(setup,config).register(`resources-${randomUUID()}@forge.example`,'Resources-Transaction-42!','Resource read')
  const projectId=randomUUID(),contextId=randomUUID(),at=new Date().toISOString(),repos=createPostgresRepositories(setup)
  await repos.projects.save({id:projectId,name:'Resources transaction',currentContextId:contextId,currentGameSpecId:null,revision:1,createdAt:at,updatedAt:at})
  await repos.contexts.save(projectId,{id:contextId,projectId,revision:1,description:'',visualStyle:'',constraints:[],createdAt:at})
  await setup.query("INSERT INTO project_memberships(id,project_id,user_id,role,status) VALUES($1,$2,$3,'owner','active')",[randomUUID(),projectId,issued.user.id])
  pool=createPostgresPool(url.href,{max:1,connectionTimeoutMillis:200})
  let active=0,nested=0,trace=[]
  const connect=pool.connect
  pool.connect=function(...args){if(active)nested++;return connect.apply(this,args)}
  pool.on('acquire',()=>{active++;trace.push(['acquire'])})
  pool.on('release',()=>{active--;trace.push(['release'])})
  pool.on('connect',client=>{
    const query=client.query
    client.query=function(...args){trace.push(['query',...args]);return query.apply(this,args)}
  })
  const provider={delete:async()=>{throw Error('read cannot delete objects')}}
  const identity=new IdentityService(pool,config),handlers=[createFrozenBusinessApiHandler,createBusinessApiHandler].map(factory=>factory(pool,identity,config,undefined,undefined,undefined,false,provider))
  const root=`/api/v1/projects/${projectId}`
  const targets=[`${root}/assets/summary`,`${root}/assets`,`${root}/assets?limit=1`,`${root}/assets?paged&limit=1`,`${root}/assets?cursor=invalid&limit=0`,`${root}/assets/missing`,`${root}/assets/missing/versions/version`,`${root}/assets/missing/versions/version/materials`,`${root}/storage/materials`,`${root}/storage/materials?limit=1`,`${root}/storage/materials/missing`,`${root}/storage/materials/missing/preview`,`${root}/storage/uploads`,'/api/v1/library/assets','/api/v1/library/assets/recent',`/api/v1/library/assets?projectId=${projectId}`]
  const normalize=value=>JSON.parse(JSON.stringify(value,(_key,item)=>item instanceof Error?{status:item.status,code:item.code,message:item.message,retryable:item.retryable}:item))
  for(const role of ['owner','editor','admin','viewer']){
    await setup.query('UPDATE project_memberships SET role=$2 WHERE project_id=$1',[projectId,role])
    for(const target of targets){
      const samples=[]
      for(const handler of handlers){
        trace=[];nested=0
        const response=await handler({method:'GET',url:target,headers:{cookie:`forge_session=${issued.token}`}},target.split('?')[0],{},'resource-read')
        assert.equal(nested,0,`${role} ${target} cannot borrow while holding the read client`)
        assert.equal(active,0,'request releases its connection')
        assert.ok(response.status<500,JSON.stringify(response.error))
        const begin=trace.findIndex(item=>item[1]==='BEGIN'),end=trace.findIndex(item=>['COMMIT','ROLLBACK'].includes(item[1]))
        assert.ok(begin>=0&&end>begin)
        assert.equal(trace.slice(begin,end).filter(item=>item[0]==='acquire').length,0)
        samples.push(normalize({response,trace}))
      }
      assert.deepEqual(samples[1],samples[0],`${role} ${target}: exact real SQL/transaction/denial-audit sequence`)
    }
  }
})

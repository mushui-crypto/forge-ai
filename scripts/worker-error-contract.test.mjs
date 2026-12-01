import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import test from 'node:test'
import ts from 'typescript'

const events=['production.batch.worker.error','agent.worker.error','workflow.worker.error','storage.derivative-worker.error','project.deletion.worker-error','server.shutdown.worker-error']
const reporter=new URL('../server/src/modules/worker/error-log.ts',import.meta.url).href

for(const mode of ['derivative','shutdown'])test(`createForgeServer reports the real ${mode} failure through stderr`,async t=>{
  let databaseUrl
  if(mode==='derivative'){
    if(!process.env.DATABASE_URL_TEST)return t.skip('explicit DATABASE_URL_TEST required for isolated derivative service fixture')
    const url=new URL(process.env.DATABASE_URL_TEST)
    assert.ok(['localhost','127.0.0.1'].includes(url.hostname),'local isolated test cluster required')
    const {createPostgresPool,migratePostgres}=await import('../server/src/persistence/postgres.ts')
    const admin=createPostgresPool(url.href,{max:1}),name=`forge_worker_log_${randomUUID().replaceAll('-','')}`
    let owned=false,setup
    t.after(async()=>{
      await setup?.end()
      try{if(owned)await admin.query(`DROP DATABASE "${name}"`)}finally{await admin.end()}
    })
    await admin.query(`CREATE DATABASE "${name}"`);owned=true;url.pathname=`/${name}`
    databaseUrl=url.href;setup=createPostgresPool(databaseUrl)
    await migratePostgres(setup)
    assert.equal((await setup.query('SELECT current_database() AS name')).rows[0].name,name)
  }
  const entry=new URL('../server/src/index.ts',import.meta.url).href
  const derivative=new URL('../server/src/modules/storage/derivative-runner.ts',import.meta.url).href
  const runner=new URL('../server/src/modules/agent-runtime/runner.ts',import.meta.url).href
  const adapter=new URL('../server/src/modules/agent-runtime/tokenbox-adapter.ts',import.meta.url).href
  const event=mode==='derivative'?'storage.derivative-worker.error':'server.shutdown.worker-error'
  const child=spawnSync(process.execPath,['--experimental-strip-types','--input-type=module','-e',`
    import assert from 'node:assert/strict'
    import {createForgeServer} from ${JSON.stringify(entry)}
    import {MaterialDerivativeRunner} from ${JSON.stringify(derivative)}
    import {ServerAgentRunner} from ${JSON.stringify(runner)}
    import {TokenBoxAdapter} from ${JSON.stringify(adapter)}
    import {setTimeout as delay} from 'node:timers/promises'
    const mode=${JSON.stringify(mode)},event=${JSON.stringify(event)}
    const failure=new RangeError('private shutdown details')
    if(mode==='derivative')MaterialDerivativeRunner.prototype.runOnce=async()=>{throw new SyntaxError('private derivative details')}
    else ServerAgentRunner.prototype.waitForIdle=async()=>{throw failure}
    const seen=new Set(),original=console.error
    console.error=line=>{original(line);seen.add(JSON.parse(line).event)}
    globalThis.fetch=()=>{throw Error('external transport forbidden')}
    const fail=async()=>{throw new TypeError('private database details')}
    const server=mode==='derivative'?createForgeServer():createForgeServer(undefined,{query:fail,connect:fail},undefined,new TokenBoxAdapter({}))
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
    try{
      if(mode==='derivative'){
        const deadline=Date.now()+8000
        while(!seen.has(event)&&Date.now()<deadline)await delay(20)
        assert.ok(seen.has(event),'derivative callback must execute')
      }
    }finally{
      await new Promise(resolve=>server.close(resolve))
      if(mode==='shutdown')await assert.rejects(server.waitForWorkerShutdown(),error=>error===failure)
      else await server.waitForWorkerShutdown()
    }
  `],{encoding:'utf8',timeout:12000,env:mode==='derivative'?{
    PATH:process.env.PATH,NODE_ENV:'development',DATABASE_URL:databaseUrl,FORGE_AGENT_RUNTIME_ENABLED:'false',
    FORGE_S3_ENDPOINT:'http://127.0.0.1:1',FORGE_S3_BUCKET:'fixture',FORGE_S3_ACCESS_KEY_ID:'fixture',FORGE_S3_SECRET_ACCESS_KEY:'fixture',
  }:{PATH:process.env.PATH,NODE_ENV:'test',FORGE_PRODUCTION_BATCH_ENABLED:'true'}})
  assert.equal(child.status,0,child.stderr)
  assert.equal(child.stdout,'')
  assert.equal(child.stderr,`{"event":"${event}","errorType":"${mode==='derivative'?'SyntaxError':'RangeError'}"}\n`)
})

test('worker error stderr preserves fixed events, byte order, Error names and non-Error privacy',()=>{
  const child=spawnSync(process.execPath,['--experimental-strip-types','--input-type=module','-e',`
    import {logWorkerError} from ${JSON.stringify(reporter)}
    const hidden=new Error('secret message',{cause:{token:'secret cause'}})
    Object.defineProperties(hidden,{name:{value:'MaskedError'},message:{get(){throw Error('message must not be read')}},stack:{get(){throw Error('stack must not be read')}}})
    const custom=new Error('secret');custom.name='Quoted"\\n错误'
    const empty=new Error('secret');empty.name=''
    const missing=new Error('secret');missing.name=undefined
    const lookalike={get name(){throw Error('non-Error name must not be read')},toJSON(){throw Error('raw error must not be serialized')}}
    for(const event of ${JSON.stringify(events)})for(const error of [new TypeError('secret'),hidden,custom,empty,missing,null,undefined,'secret',42,0n,Symbol('secret'),lookalike])logWorkerError(event,error)
  `],{encoding:'utf8',timeout:10000,env:{PATH:process.env.PATH}})
  assert.equal(child.status,0,child.stderr)
  assert.equal(child.stdout,'')
  const names=['TypeError','MaskedError','Quoted"\n错误','',undefined,...Array(7).fill('UnknownError')]
  const expected=events.flatMap(event=>names.map(name=>`{"event":${JSON.stringify(event)}${name===undefined?'':`,"errorType":${JSON.stringify(name)}`}}\n`)).join('')
  assert.equal(child.stderr,expected)
})

test('worker error serializers have one owner, without parallel inline implementations',()=>{
  const text=readFileSync(new URL('../server/src/index.ts',import.meta.url),'utf8')
  const source=ts.createSourceFile('index.ts',text,ts.ScriptTarget.Latest,true)
  const inline=[]
  function visit(node){
    if(ts.isObjectLiteralExpression(node)){
      const event=node.properties.find(p=>p.name?.getText(source)==='event')?.initializer
      if(event&&ts.isStringLiteral(event)&&events.includes(event.text))inline.push(event.text)
    }
    ts.forEachChild(node,visit)
  }
  visit(source)
  assert.deepEqual(inline,[],'six old inline serializers must remain deleted; service tests verify actual wiring')
})

test('createForgeServer reports real batch, Agent, Workflow and deletion failures through stderr',()=>{
  const entry=new URL('../server/src/index.ts',import.meta.url).href
  const adapter=new URL('../server/src/modules/agent-runtime/tokenbox-adapter.ts',import.meta.url).href
  const child=spawnSync(process.execPath,['--experimental-strip-types','--input-type=module','-e',`
    import {createForgeServer} from ${JSON.stringify(entry)}
    import {TokenBoxAdapter} from ${JSON.stringify(adapter)}
    import {setTimeout as delay} from 'node:timers/promises'
    const seen=new Set(),original=console.error
    console.error=line=>{original(line);seen.add(JSON.parse(line).event)}
    globalThis.fetch=()=>{throw Error('external transport forbidden')}
    const fail=async()=>{throw new TypeError('private database details')}
    const pool={query:fail,connect:fail}
    const config={environment:'test',corsOrigins:new Set(['http://localhost:5173']),maxBodyBytes:65536,apiOnly:true,sessionTtlSeconds:3600,sessionIdleSeconds:1800,registrationEnabled:true,loginFailureLimit:5,loginFailureWindowSeconds:60}
    const server=createForgeServer(config,pool,undefined,new TokenBoxAdapter({}))
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
    try{
      const deadline=Date.now()+8000
      while(seen.size<4&&Date.now()<deadline)await delay(20)
      if(seen.size!==4)throw Error('worker callbacks did not execute')
    }finally{
      await new Promise(resolve=>server.close(resolve))
      await server.waitForWorkerShutdown()
    }
  `],{encoding:'utf8',timeout:12000,env:{PATH:process.env.PATH,FORGE_PRODUCTION_BATCH_ENABLED:'true'}})
  assert.equal(child.status,0,child.stderr)
  assert.equal(child.stdout,'')
  const expected=new Set([
    '{"event":"production.batch.worker.error","errorType":"TypeError"}',
    '{"event":"agent.worker.error","errorType":"PersistenceError"}',
    '{"event":"workflow.worker.error","errorType":"PersistenceError"}',
    '{"event":"project.deletion.worker-error","errorType":"TypeError"}',
  ])
  const lines=child.stderr.trimEnd().split('\n')
  assert.deepEqual(new Set(lines),expected)
  for(const line of lines)assert.ok(expected.has(line),'no unexpected stderr fields or error detail')
})

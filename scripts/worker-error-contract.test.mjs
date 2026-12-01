import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {assertWorkerServiceFailure} from './lib/worker-error-service.mjs'
import test from 'node:test'
import ts from 'typescript'

const events=['production.batch.worker.error','agent.worker.error','workflow.worker.error','storage.derivative-worker.error','project.deletion.worker-error','server.shutdown.worker-error']
const reporter=new URL('../server/src/modules/worker/error-log.ts',import.meta.url).href

test('createForgeServer reports derivative failures through stderr',()=>{
  assertWorkerServiceFailure('derivative','postgresql://127.0.0.1:1/test')
})

test('createForgeServer preserves shutdown rejection and stderr',()=>{
  assertWorkerServiceFailure('shutdown')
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

const workerSources=[
  ['ProductionBatchCoordinator','production-plans/batches','runOnce','production.batch.worker.error','TypeError'],
  ['ServerAgentRunner','agent-runtime/runner','runOnce','agent.worker.error','PersistenceError'],
  ['WorkflowScheduler','workflow-runtime/scheduler','runOnce','workflow.worker.error','PersistenceError'],
  ['MembershipService','membership/service','processProjectDeletion','project.deletion.worker-error','TypeError'],
]
for(const [source,,,event,errorType] of workerSources)test(`isolated failure from ${source} logs its own event`,()=>{
  const entry=new URL('../server/src/index.ts',import.meta.url).href
  const adapter=new URL('../server/src/modules/agent-runtime/tokenbox-adapter.ts',import.meta.url).href
  const child=spawnSync(process.execPath,['--experimental-strip-types','--input-type=module','-e',`
    import {createForgeServer} from ${JSON.stringify(entry)}
    import {TokenBoxAdapter} from ${JSON.stringify(adapter)}
    import {setTimeout as delay} from 'node:timers/promises'
    // Only the selected source executes its real method against the failing pool.
    for(const [name,module,method] of ${JSON.stringify(workerSources)}){
      if(name===${JSON.stringify(source)})continue
      const exports=await import(new URL(module+'.ts',${JSON.stringify(new URL('../server/src/modules/',import.meta.url).href)}))
      exports[name].prototype[method]=async()=>false
    }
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
      while(seen.size===0&&Date.now()<deadline)await delay(20)
      if(seen.size===0)throw Error('worker callbacks did not execute')
    }finally{
      await new Promise(resolve=>server.close(resolve))
      await server.waitForWorkerShutdown()
    }
  `],{encoding:'utf8',timeout:12000,env:{PATH:process.env.PATH,FORGE_PRODUCTION_BATCH_ENABLED:'true'}})
  assert.equal(child.status,0,child.stderr)
  assert.equal(child.stdout,'')
  assert.equal(child.stderr,JSON.stringify({event,errorType})+'\n')
})

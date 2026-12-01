import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'

export function assertWorkerServiceFailure(mode,databaseUrl){
  const entry=new URL('../../server/src/index.ts',import.meta.url).href
  const derivative=new URL('../../server/src/modules/storage/derivative-runner.ts',import.meta.url).href
  const runner=new URL('../../server/src/modules/agent-runtime/runner.ts',import.meta.url).href
  const adapter=new URL('../../server/src/modules/agent-runtime/tokenbox-adapter.ts',import.meta.url).href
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
}

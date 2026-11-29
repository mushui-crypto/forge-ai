import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {readFile} from 'node:fs/promises'
import {runInNewContext} from 'node:vm'
import test from 'node:test'
import {setTimeout as delay} from 'node:timers/promises'

// Execute the complete current killAt lifecycle and actual fixture poller.
// Only process composition and fixture values change; no PG/S3 operation runs.
const sourceUrl=new URL('./p09-d1-fixes.test.mjs',import.meta.url)
const source=await readFile(sourceUrl,'utf8')
const killAtSource=source.match(/   async function killAt\(point\)\{[\s\S]*?\n   \}/)?.[0]
assert.ok(killAtSource,'complete cleanup lifecycle function must be present')
const fixture=await readFile(new URL('./lib/p09-c02-03-fixture.mjs',import.meta.url),'utf8')
const untilSource=fixture.match(/export (async function until\([^\n]+)/)?.[1]
assert.ok(untilSource,'actual fixture polling implementation must be present')
const until=runInNewContext(`(${untilSource})`,{delay})
for(const [label,action,expectedCode,expectedSignal] of [
  ['signal exit',"process.kill(process.pid,'SIGKILL')",null,'SIGKILL'],
  ['natural exit','process.exit(0)',0,null],
  ['nonzero exit','process.exit(7)',7,null],
  ['checkpoint',"process.send({event:'checkpoint'});setInterval(()=>{},1000)",null,'SIGKILL'],
  ['timeout','setInterval(()=>{},1000)',null,'SIGKILL'],
])test(`complete cleanup lifecycle: ${label}`,{timeout:20000},async()=>{
  let child,exited,closed
  const diagnostics=[]
  const fork=()=>{
    // Real IPC: killAt sends its request and the child responds only after it.
    child=spawn(process.execPath,['-e',`process.once('message',()=>{process.stderr.write('probe diagnostic');${action}})`],{stdio:['ignore','ignore','pipe','ipc']})
    exited=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve)})
    closed=new Promise(resolve=>child.once('close',resolve))
    return child
  }
  const killAt=runInNewContext(`(${killAtSource.replaceAll('import.meta.url','sourceUrl')})`,{
    fork,until,URL,sourceUrl:sourceUrl.href,assert,process,
    pool:{options:{connectionString:'unused'}},op:'unused',cleanupBucket:'unused',
    t:{diagnostic:message=>diagnostics.push(message)},
  })
  const started=Date.now()
  try{
    if(label==='checkpoint'){
      await killAt('probe')
      assert.equal(diagnostics.length,1,'checkpoint follows the real kill-and-wait branch')
    }else if(label==='timeout'){
      await assert.rejects(killAt('probe'),/Timed out: cleanup probe/)
      assert.ok(Date.now()-started>=15000,'unchanged default timeout must elapse')
    }else{
      await assert.rejects(killAt('probe'),/probe diagnostic/)
      assert.ok(Date.now()-started<5000,'early exit fails before the default timeout')
    }
    assert.equal(child.exitCode,expectedCode)
    assert.equal(child.signalCode,expectedSignal,'real lifecycle has already reaped the child')
  }finally{
    // Harness fallback prevents failed assertions from leaking a real child.
    if(child?.exitCode===null&&child.signalCode===null)child.kill('SIGKILL')
    await exited
    await closed
  }
})

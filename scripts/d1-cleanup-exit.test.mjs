import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {readFile} from 'node:fs/promises'
import {runInNewContext} from 'node:vm'
import test from 'node:test'
import {setTimeout as delay} from 'node:timers/promises'

// Execute the actual killAt polling callback without provisioning its PG/S3 fixture.
const source=await readFile(new URL('./p09-d1-fixes.test.mjs',import.meta.url),'utf8')
const callback=source.match(/await until\((\(\)=>\{[^\n]+\}),`cleanup \$\{point\}`\)/)?.[1]
assert.ok(callback,'cleanup checkpoint polling callback must be present')
const fixture=await readFile(new URL('./lib/p09-c02-03-fixture.mjs',import.meta.url),'utf8')
const untilSource=fixture.match(/export (async function until\([^\n]+)/)?.[1]
assert.ok(untilSource,'actual fixture polling implementation must be present')
const until=runInNewContext(`(${untilSource})`,{delay})
for(const [label,program,expectedCode,expectedSignal] of [
  ['signal exit',"process.kill(process.pid,'SIGKILL')",null,'SIGKILL'],
  ['natural exit','process.exit(0)',0,null],
  ['nonzero exit','process.exit(7)',7,null],
])test(`cleanup checkpoint detects ${label}`,{timeout:5000},async()=>{
  const child=spawn(process.execPath,['-e',program],{stdio:['ignore','ignore','pipe']})
  let stderr='';child.stderr.on('data',bytes=>{stderr+=bytes})
  const exited=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve)})
  try{
    const poll=runInNewContext(callback,{child,messages:[],stderr:'fixture diagnostic'})
    assert.equal(poll(),false,'live child keeps waiting')
    await exited
    assert.equal(child.exitCode,expectedCode);assert.equal(child.signalCode,expectedSignal)
    assert.throws(poll,/fixture diagnostic/,'exited child fails immediately instead of waiting 15 seconds')
    await assert.rejects(until(poll,'cleanup probe'),/fixture diagnostic/)
    assert.equal(stderr,'')
  }finally{
    if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL')
    await exited
  }
})
test('live child retains the actual 15-second checkpoint timeout and is reaped',{timeout:20000},async()=>{
  const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'})
  const exited=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve)})
  try{
    const poll=runInNewContext(callback,{child,messages:[],stderr:''})
    const started=Date.now()
    await assert.rejects(until(poll,'cleanup timeout probe'),/Timed out: cleanup timeout probe/)
    assert.ok(Date.now()-started>=15000,'unchanged default timeout must elapse')
    assert.equal(child.exitCode,null);assert.equal(child.signalCode,null)
  }finally{
    if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL')
    await exited
  }
  assert.equal(child.signalCode,'SIGKILL')
})
test('live cleanup checkpoint still releases the wait',()=>{
  const poll=runInNewContext(callback,{child:{exitCode:null,signalCode:null},messages:[{event:'checkpoint'}],stderr:''})
  assert.equal(poll(),true)
})

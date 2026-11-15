import assert from 'node:assert/strict'
import test from 'node:test'
import {spawn} from 'node:child_process'
import {mkdtemp,writeFile,readdir,readFile,chmod,rm} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import sharp from 'sharp'
import {createDecoderIsolation,assertMediaIsolation} from '../server/src/modules/workflow-runtime/media-isolation.ts'
import {decodeOutputImage} from '../server/src/modules/workflow-runtime/media.ts'

const root=process.env.FORGE_OUTPUT_CGROUP_ROOT
assert.equal(process.platform,'linux','Real Linux required; no skip')
assert.ok(root,'Delegated cgroup required; no skip')
const wait=async(fn,label)=>{for(let i=0;i<400;i++){const v=await fn();if(v)return v;await delay(5)}throw Error(`Timeout: ${label}`)}
const directories=()=>readdir(root)
async function decoderPid(before){return wait(async()=>{for(const name of await directories()){if(before.includes(name)||!name.startsWith('forge-output-'))continue;try{const pid=Number((await readFile(path.join(root,name,'cgroup.procs'),'utf8')).trim().split('\n')[0]);if(pid)return pid}catch{}}},'owned decoder PID')}
const png=await sharp({create:{width:2,height:3,channels:3,background:'red'}}).png().toBuffer()

test('Linux real cgroup configuration and valid PNG/JPEG complete decoding',async t=>{
 await assertMediaIsolation()
 const bytes=[png,await sharp({create:{width:2,height:3,channels:3,background:'red'}}).jpeg().toBuffer()]
 for(const b of bytes)assert.equal((await decodeOutputImage(b)).width,2)
 t.diagnostic(`kernel=${os.release()} cgroup=${root}`)
})
for(const count of [3,10])test(`Linux ${count} real PNG decodes use bounded admission`,async()=>{
 const results=await Promise.all(Array.from({length:count},()=>decodeOutputImage(png)));assert.equal(results.length,count);assert.ok(results.every(m=>m.height===3))
})
test('Linux decoder queue overflow is transient and does not leak capacity',async()=>{
 const results=await Promise.allSettled(Array.from({length:11},()=>decodeOutputImage(png)))
 assert.equal(results.filter(r=>r.status==='fulfilled').length,10)
 assert.equal(results.filter(r=>r.status==='rejected'&&r.reason.classification==='transient').length,1)
 assert.equal((await decodeOutputImage(png)).height,3)
})
test('Linux kernel kills native allocation above 256 MiB; memory.events proves OOM',async t=>{
 const before=await directories(),isolation=await createDecoderIsolation(),directory=(await directories()).find(n=>!before.includes(n))
 const child=spawn(process.execPath,['-e',"process.stdin.once('data',()=>{const bytes=Buffer.alloc(320*1024*1024,1);process.stdout.write(String(bytes[bytes.length-1]));setInterval(()=>{},1000)})"],{stdio:['pipe','pipe','pipe']})
 const exited=new Promise(resolve=>child.once('close',(code,signal)=>resolve({code,signal})))
 try{
   await isolation.attach(child.pid);child.stdin.end('allocate')
   const result=await exited;assert.equal(result.signal,'SIGKILL')
   const events=await readFile(path.join(root,directory,'memory.events'),'utf8'),peak=Number((await readFile(path.join(root,directory,'memory.peak'),'utf8')).trim())
   assert.ok(Number(events.match(/^oom_kill (\d+)/m)?.[1])>=1);assert.ok(peak>=250*1024*1024)
   t.diagnostic(JSON.stringify({nativeAllocationBytes:320*1024*1024,limitBytes:256*1024*1024,peak,events,result}))
 }finally{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');await exited;await isolation.close()}
})
test('Linux missing, failed, non-executable and timed-out monitor all fail closed',async t=>{
 const original=process.env.PATH,directory=await mkdtemp(path.join(os.tmpdir(),'forge-d1-monitor-')),file=path.join(directory,'ps')
 try{
   const modes=[['missing',null],['failed','#!/bin/sh\nexit 1\n'],['timeout','#!/bin/sh\nexec /bin/sleep 2\n'],['non-executable','#!/bin/sh\nexit 0\n']]
   for(const [mode,body]of modes){
     await rm(file,{force:true});if(body){await writeFile(file,body);await chmod(file,mode==='non-executable'?0o600:0o700)}
     process.env.PATH=directory;await assert.rejects(decodeOutputImage(png),e=>e.classification==='executor_unavailable');t.diagnostic(`monitor ${mode}: rejected`)
   }
 }finally{process.env.PATH=original;await rm(directory,{recursive:true,force:true})}
 assert.equal((await decodeOutputImage(png)).height,3)
})
test('Linux zero RSS still fails closed while the decoder is alive',async()=>{
 const original=process.env.PATH,directory=await mkdtemp(path.join(os.tmpdir(),'forge-d1-monitor-'))
 const before=await directories()
 try{
   await writeFile(path.join(directory,'ps'),`#!/bin/sh
if [ ! -e "$0.primed" ]; then
  sample=$(/bin/ps "$@") || exit "$?"
  /bin/kill -STOP "$4" || exit "$?"
  : > "$0.primed"
  printf '%s\\n' "$sample"
else
  printf '0\\n'
fi
`,{mode:0o700})
   process.env.PATH=directory
   await assert.rejects(decodeOutputImage(png),error=>error.classification==='executor_unavailable')
   assert.deepEqual(await directories(),before)
 }finally{process.env.PATH=original;await rm(directory,{recursive:true,force:true})}
 assert.equal((await decodeOutputImage(png)).height,3)
})
test('Linux stopped decoder exceeds 10-second wall-clock budget and is killed', {timeout:15000},async t=>{
 const before=await directories(),start=Date.now(),result=decodeOutputImage(png),handled=assert.rejects(result,e=>e.classification==='output_validation')
 const pid=await decoderPid(before);process.kill(pid,'SIGSTOP');await handled
 const ms=Date.now()-start;assert.ok(ms>=9500&&ms<14000);assert.throws(()=>process.kill(pid,0));t.diagnostic(JSON.stringify({stoppedPid:pid,elapsedMs:ms}))
})
test('Linux cancellation kills a stopped decoder and releases admission',async()=>{
 const before=await directories(),controller=new AbortController(),result=decodeOutputImage(png,controller.signal),handled=assert.rejects(result,e=>e.classification==='cancelled')
 const pid=await decoderPid(before);process.kill(pid,'SIGSTOP');controller.abort();await handled
 assert.throws(()=>process.kill(pid,0));assert.equal((await decodeOutputImage(png)).height,3)
})
test('Linux image boundaries and malformed content reject the whole image',async()=>{
 for(const b of [png.subarray(0,20),Buffer.from('<svg/>'),Buffer.alloc(50*1024*1024+1)])await assert.rejects(decodeOutputImage(b),e=>e.classification==='output_validation')
 for(const [width,height]of [[16385,1],[8000,5001]]){
   const b=await sharp({create:{width,height,channels:3,background:'red'}}).png().toBuffer();await assert.rejects(decodeOutputImage(b),e=>e.classification==='output_validation')
 }
})

import assert from 'node:assert/strict'
import {execFileSync, fork} from 'node:child_process'
import {once} from 'node:events'
import {hostname} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'

export const monotonicMs=()=>Number(process.hrtime.bigint())/1e6

function kernelEvents(){
  const container=hostname()
  assert.match(container,/^[0-9a-f]{12}$/,'Expected Docker-owned hostname')
  const log=execFileSync('dmesg',['--color=never'],{encoding:'utf8',timeout:2000,maxBuffer:8*1024*1024})
  return log.split('\n').flatMap(line=>{
    const match=line.match(/^\[\s*(\d+\.\d+)\] oom-kill:constraint=CONSTRAINT_MEMCG,.*\boom_memcg=(\/docker\/([a-f0-9]{64})\/forgemedia\.slice\/forge-media-decoder\.service),.*\bpid=(\d+)/)
    return match&&match[3].startsWith(container)?[{atMs:Number(match[1])*1000,cgroup:match[2],hostPid:Number(match[4]),message:line}]:[]
  })
}

export async function collectProbe(config,execute,emit){
  const probe=fork(new URL('./probe.mjs',import.meta.url),[],{stdio:['ignore','pipe','ignore','ipc']})
  const done=once(probe,'close')
  let body=''
  probe.stdout.on('data',chunk=>{body+=chunk})
  let fault
  try{
    const ready=once(probe,'message').then(([message])=>assert.equal(message,'ready'))
    probe.send(config)
    await Promise.race([ready,done.then(()=>{throw Error('Probe exited before baseline')}),
      delay(3000,null,{ref:false}).then(()=>{throw Error('Probe baseline deadline')})])
    await delay(config.interval*3)
    fault=await execute()
    await delay(config.interval*3)
  }finally{
    if(probe.connected)probe.send('stop')
    const [code]=await done
    for(const line of body.trim().split('\n').filter(Boolean))emit(JSON.parse(line))
    assert.equal(code,0,'Independent probe failed')
  }
  const evidence=body.trim().split('\n').filter(Boolean).map(JSON.parse)
  const samples=evidence.filter(row=>row.event==='probe.sample')
  const stats=Object.fromEntries(['health','output','version','pg','process'].map(channel=>{
    const rows=samples.filter(row=>row.channel===channel)
    return [channel,{samples:rows.length,failed:rows.filter(row=>!row.ok).length,missed:rows.reduce((n,row)=>n+row.missed,0)}]
  }))
  return {fault,evidence,stats}
}

export async function observeWindow(config,execute,emit){
  const before=kernelEvents()
  const {fault,evidence}=await collectProbe(config,execute,emit)
  const start=evidence.find(row=>row.event==='probe.start')
  assert.equal(start?.bootId,fault.bootId,'Probe and Worker boot IDs differ')
  const after=kernelEvents().filter(event=>!before.some(row=>row.message===event.message))
  const {worker,requestEnteredMs,responseReceivedMs}=fault
  const t1=Number(worker.startMonotonicUs)/1000
  const t3=Number(worker.exitMonotonicUs)/1000
  const t4=worker.cleanupStartedNs/1e6
  const t5=worker.cleanupConfirmedNs/1e6
  const t6=worker.monotonicNs/1e6
  const candidates=after.filter(event=>t1<=event.atMs&&event.atMs<=t3)
  const t2=candidates.length===1?candidates[0].atMs:null
  const ordered=t2!==null&&[requestEnteredMs,t1,t2,t3,t4,t5,t6,responseReceivedMs]
    .every((value,index,all)=>Number.isFinite(value)&&(index===0||value>=all[index-1]))
  const samples=evidence.filter(row=>row.event==='probe.sample')
  const channels=Object.fromEntries(['health','output','version','pg','process'].map(channel=>{
    const rows=samples.filter(row=>row.channel===channel)
    const inside=ordered?rows.filter(row=>t2<=row.start&&row.end<=t5):[]
    const before=ordered?rows.filter(row=>row.end<=t2).at(-1):undefined
    const after=ordered?rows.find(row=>row.start>=t5):undefined
    const window=rows.filter(row=>ordered&&row.end>=t2&&row.start<=t5)
    return [channel,{samples:rows.length,failed:rows.filter(row=>!row.ok).length,
      missed:rows.reduce((n,row)=>n+row.missed,0),inside:inside.length,
      bracketed:Boolean(before?.ok&&after?.ok),
      covered:Boolean(inside.length&&before?.ok&&after?.ok&&window.every(row=>row.ok&&!row.missed)&&
        t2-before.end<=config.interval*2&&after.start-t5<=config.interval*2)}]
  }))
  const verified=ordered&&Object.values(channels).every(channel=>channel.covered&&!channel.failed)
  emit({event:'window.result',verified,bootId:fault.bootId,requestId:fault.requestId,taskId:worker.taskId,
    t0:requestEnteredMs,t1,t2,t3,t4,t5,t6,t7:responseReceivedMs,kernel:candidates,channels})
  return verified
}

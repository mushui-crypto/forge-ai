// The driver sends fixture credentials over a private IPC channel.
import {once} from 'node:events'
import {readFile} from 'node:fs/promises'
import {setTimeout as delay} from 'node:timers/promises'
import pg from 'pg'

const ms=()=>Number(process.hrtime.bigint())/1e6
const record=(event,fields)=>console.log(JSON.stringify({event,...fields}))
let stopping=false
const [config]=await once(process,'message')
const {interval,timeout,base,origin,cookie,outputPath,versionPath,apiPid,databaseUrl}=config
const duration=config.duration??10000
if(![10000,45000].includes(duration))throw Error('Invalid probe duration')
if(!Number.isInteger(interval)||interval<5||interval>250||timeout!==500)throw Error('Invalid probe timing')
const bootId=(await readFile('/proc/sys/kernel/random/boot_id','utf8')).trim()
const group=(await readFile('/proc/self/cgroup','utf8')).trim()
if(group.includes('forgemedia.slice'))throw Error('Probe shares media isolation')
const pool=new pg.Pool({connectionString:databaseUrl,max:1,connectionTimeoutMillis:timeout,query_timeout:timeout})
const http=async(path,authorized)=>{
  const response=await fetch(base+path,{signal:AbortSignal.timeout(timeout),
    headers:authorized?{origin,cookie}:{}})
  await response.arrayBuffer()
  return response.status
}
const channels={
  health:()=>http('/api/v1/health',false),
  output:()=>http(outputPath,true),
  version:()=>http(versionPath,true),
  pg:async()=>Number((await pool.query('SELECT 1 AS probe')).rows[0].probe),
  process:async()=>{
    const status=await readFile('/proc/'+apiPid+'/status',{encoding:'utf8',signal:AbortSignal.timeout(timeout)})
    return status.match(/^State:\s+([A-Z])/m)?.[1]??null
  }
}
process.on('message',message=>{if(message==='stop')stopping=true})
process.on('disconnect',()=>{stopping=true})
const deadline=ms()+duration
const ready=new Set()
record('probe.start',{bootId,pid:process.pid,group,apiPid,interval,timeout,atMs:ms()})
await Promise.all(Object.entries(channels).map(async([channel,run])=>{
  let due=ms()
  while(!stopping&&ms()<deadline){
    const start=ms()
    const missed=Math.max(0,Math.floor((start-due)/interval))
    let value=null,error=null
    try{value=await run()}catch(failure){error=failure.name}
    const end=ms()
    const ok=error===null&&(channel==='process'?['R','S','D'].includes(value):value===(channel==='pg'?1:200))
    record('probe.sample',{channel,due,start,end,elapsed:end-start,delay:start-due,missed,value,error,ok})
    if(ok&&!ready.has(channel)){
      ready.add(channel)
      if(ready.size===Object.keys(channels).length)process.send?.('ready')
    }
    due+=(missed+1)*interval
    // One in-flight request per channel. Delayed ticks are recorded, not queued.
    await delay(Math.max(0,due-ms()))
  }
}))
await pool.end()
record('probe.end',{atMs:ms(),stopped:stopping})
if(process.connected)process.disconnect()

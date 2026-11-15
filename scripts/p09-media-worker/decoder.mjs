// Qualification wrapper. PNG/JPEG decoding uses the unchanged repository decoder.
import fs from 'node:fs/promises'
import {createReadStream} from 'node:fs'
import {createConnection} from 'node:net'
import {spawn} from 'node:child_process'
import {setTimeout as delay} from 'node:timers/promises'
const task='/var/lib/forge-media-qualification/current'
const emit=value=>process.stdout.write(`${JSON.stringify(value)}\n`)
while(true){try{await fs.access(`${task}/go`);break}catch{await delay(10)}}
const {mode}=JSON.parse(await fs.readFile(`${task}/job.json`,'utf8'))
const denied={}
for(const [name,path] of Object.entries({otherTask:'/var/lib/forge-media-qualification/other-task/secret',workerData:'/var/lib/forge-media-worker/private-test',broker:'/run/forge-media-broker/control.sock'})){
  try{await fs.access(path);denied[name]=false}catch(e){denied[name]=['EACCES','ENOENT'].includes(e.code)}
}
denied.docker=await new Promise(resolve=>{
  const conn=createConnection('/run/docker.sock')
  conn.once('connect',()=>{conn.destroy();resolve(false)})
  conn.once('error',error=>resolve(['EACCES','EPERM','ENOENT','ECONNREFUSED','ENOTSOCK'].includes(error.code)))
})
const group=(await fs.readFile('/proc/self/cgroup','utf8')).trim()
emit({event:'started',uid:process.getuid(),pid:process.pid,group,denied})
if(Object.values(denied).some(v=>!v))process.exit(3)
if(mode==='oom'){
  // One fixed allocation, only after the broker verifies this unit's kernel limits.
  const bytes=Buffer.alloc(280*1024*1024, 0x5a)
  emit({event:'unexpected_allocation', size:bytes.length})
  process.exit(4)
}else if(mode==='pids'){
  const children=[]
  let denied=false
  for(let i=0;i<32;i++){
    const child=spawn('/bin/sleep',['15'],{stdio:'ignore'})
    const started=await new Promise(resolve=>{
      child.once('spawn',()=>resolve(true))
      child.once('error',error=>{denied=error.code==='EAGAIN';resolve(false)})
    })
    if(!started)break
    children.push(child.pid)
    emit({event:'descendant',pid:child.pid})
  }
  emit({event:'pid_probe',denied,count:children.length})
  await delay(500)
  process.exit(denied?19:4)
}else if(['timeout','cancel','crash','race-before','race-at'].includes(mode)){
  const child=spawn('/bin/sleep',['60'],{stdio:'ignore'})
  emit({event:'descendant',pid:child.pid})
  await delay(400)
  if(mode==='crash')process.exit(17)
  await delay(60_000)
}else{
  if(mode==='near')await delay(28_500)
  const child=spawn(process.execPath,['--max-old-space-size=128',new URL('./image-decode.mjs',import.meta.url).pathname],{stdio:['pipe','pipe','ignore']})
  emit({event:'decoder',pid:child.pid})
  let output=''
  child.stdout.on('data',c=>{output+=c;if(output.length>1024)child.kill('SIGKILL')})
  const done=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>resolve({code,signal}))})
  child.stdin.on('error',()=>{})
  const input=createReadStream(`${task}/input`)
  input.on('error',()=>child.kill('SIGKILL'))
  input.pipe(child.stdin)
  child.once('close',()=>input.destroy())
  const result=await done
  if(result.code!==0)process.exit(2)
  emit({event:'decoded',...JSON.parse(output)})
}

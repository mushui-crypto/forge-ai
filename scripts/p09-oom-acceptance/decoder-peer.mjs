import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {readFile, readdir, rmdir, mkdir, writeFile, statfs} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

const decoder = fileURLToPath(new URL('../../server/src/modules/workflow-runtime/image-decode.mjs', import.meta.url))
const injection = fileURLToPath(new URL('./decoder-injection.mjs', import.meta.url))
const root = '/sys/fs/cgroup/decoders'
const limits = {'memory.max':'268435456', 'memory.swap.max':'0', 'memory.oom.group':'1', 'pids.max':'32'}
const read = async (dir, file) => (await readFile(join(dir,file),'utf8')).trim()
const resources = async dir => Object.fromEntries(await Promise.all(
  ['memory.current','memory.peak','memory.events','cgroup.procs'].map(async file => [file,await read(dir,file)])))
export const record = (event, fields) => console.log(JSON.stringify({event,at:new Date().toISOString(),ts:performance.now(),...fields}))

export async function preflight() {
  assert.equal(process.platform,'linux')
  assert.equal(await read('/proc/1','cgroup'),'0::/supervisor')
  assert.equal((await statfs(root)).type,0x63677270)
  assert.deepEqual(await readdir(root).then(files=>files.filter(name=>name.startsWith('task-'))),[])
  for(const [file,value] of Object.entries({'memory.max':'536870912','memory.swap.max':'0','pids.max':'96'})) {
    assert.equal(await read(root,file),value)
  }
  record('preflight',{group:await read('/proc/self','cgroup'),parent:await resources(root)})
}

export async function decodeInCgroup(identity, bytes, mode, stop) {
  assert.match(identity.taskId,/^[0-9a-f-]{36}$/)
  const dir = join(root,'task-'+identity.taskId)
  await mkdir(dir)
  let child, done, watchdog, timedOut=false, stderr=''
  const cancel=()=>child?.kill('SIGKILL')
  try {
    const parentBefore = await resources(root)
    for (const [file,value] of Object.entries(limits)) {
      await writeFile(join(dir,file),value)
      assert.equal(await read(dir,file),value)
    }
    const before = await resources(dir)
    // The gate holds the shell until its PID is in the leaf. exec preserves PID.
    child = spawn('/bin/sh',['-ec','read -r gate <&3; exec "$@"','sh',process.execPath,
      ...(mode ? ['--import',injection] : []),decoder],{
      env:{PATH:process.env.PATH,FORGE_C02_04B_EXTERNAL_DEADLINE:'1',FORGE_TEST_OOM_STAGE:mode??''},
      stdio:['pipe','pipe','pipe','pipe']
    })
    done = once(child,'exit')
    stop.throwIfAborted()
    stop.addEventListener('abort',cancel,{once:true})
    child.stdin.on('error',()=>{})
    child.stdio[3].on('error',()=>{})
    child.stderr.on('data',chunk=>{
      stderr+=chunk
      if(stderr==='inject:'+mode+'\n')record('decoder.injection',{taskId:identity.taskId,mode})
    })
    let output=''
    child.stdout.on('data',chunk=>{output+=chunk})
    watchdog=setTimeout(()=>{timedOut=true;child.kill('SIGKILL')},30000)
    await writeFile(join(dir,'cgroup.procs'),String(child.pid))
    assert.equal(await read(dir,'cgroup.procs'),String(child.pid))
    assert.equal(await read('/proc/'+child.pid,'cgroup'),'0::/decoders/task-'+identity.taskId)
    record('decoder.start',{identity,mode,pid:child.pid,limits,before,parentBefore})
    child.stdio[3].end('go\n')
    child.stdin.end(bytes)
    const [code,signal]=await done
    await Promise.all([onceClosed(child.stdout),onceClosed(child.stderr)])
    const after=await resources(dir)
    const parentAfter=await resources(root)
    record('decoder.exit',{taskId:identity.taskId,mode,code,signal,timedOut,stderr,after,parentAfter})
    assert.equal(after['cgroup.procs'],'')
    stop.throwIfAborted()
    assert.equal(timedOut,false)
    assert.match(await read(root,'memory.events.local'),/^oom 0$/m)
    assert.match(await read('/sys/fs/cgroup','memory.events.local'),/^oom_kill 0$/m)
    if(mode) {
      assert.equal(stderr,'inject:'+mode+'\n')
      assert.equal(code,null)
      assert.equal(signal,'SIGKILL')
      assert.match(before['memory.events'],/^oom_kill 0$/m)
      assert.match(after['memory.events'],/^oom_kill [1-9][0-9]*$/m)
      assert.match(after['memory.events'],/^oom_group_kill 1$/m)
      return {status:'unavailable'}
    }
    assert.equal(code,0)
    assert.equal(signal,null)
    assert.match(after['memory.events'],/^oom_kill 0$/m)
    return {...JSON.parse(output),status:'verified'}
  } finally {
    clearTimeout(watchdog)
    stop.removeEventListener('abort',cancel)
    if(child && child.exitCode===null && child.signalCode===null) {
      child.kill('SIGKILL')
      await done
    }
    await rmdir(dir)
    record('decoder.cleanup',{taskId:identity.taskId,groupRemoved:true,parent:await resources(root)})
  }
}

function onceClosed(stream) {
  return stream.closed ? Promise.resolve() : once(stream,'close')
}

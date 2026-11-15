// Narrow engineering evidence runner. Never claims full D1 acceptance.
import {spawn,execFileSync} from 'node:child_process'
import {readFile,writeFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'

const directory='docs/architecture/phase-09/d1-evidence'
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
async function fingerprint(){
  const paths=execFileSync('git',['ls-files','--cached','--others','--exclude-standard','-z'],{encoding:'utf8'}).split('\0').filter(p=>/^(src\/|server\/|scripts\/|package.*\.json$|(?:vite|tsconfig).*\.(?:ts|json)$)/.test(p)).sort()
  const aggregate=createHash('sha256'),files=[]
  for(const path of paths){const bytes=await readFile(path);aggregate.update(path);aggregate.update(bytes);files.push({path,sha256:sha(bytes)})}
  return{hash:aggregate.digest('hex'),files}
}
const before=await fingerprint(),baseline=JSON.parse(await readFile(`${directory}/nonmedia-fingerprint.json`,'utf8'))
const report={startedAt:new Date().toISOString(),scope:'D1 non-media targeted evidence only; no full regression or media qualification',d1Status:'Implementation Complete / Acceptance Blocked',c0204Status:'Blocked',media:'fail-closed; not exercised',before,checks:[]}
for(const[name,command,args]of [
  ['nonmedia',process.execPath,['--experimental-strip-types','--test','scripts/p09-d1-nonmedia.test.mjs']],
  ['syntax',process.execPath,['--check','scripts/p09-d1-nonmedia.test.mjs']],
  ['typecheck','npm',['run','typecheck']],
  ['lint','npm',['run','lint']],
  ['diff-check','git',['diff','--check']],
]){
  const started=Date.now(),child=spawn(command,args,{env:process.env,stdio:['ignore','pipe','pipe']});let log=''
  for(const stream of [child.stdout,child.stderr])stream.on('data',bytes=>{log+=bytes})
  const exitCode=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve)})
  const count=key=>{const matches=[...log.matchAll(new RegExp(`(?:ℹ |# )${key} (\\d+)`,'g'))];return matches.length?Number(matches.at(-1)[1]):null}
  const skipped=count('skipped'),logPath=`${directory}/nonmedia-${name}.log`
  await writeFile(logPath,log)
  const result={name,command:[command,...args].join(' '),exitCode,status:exitCode!==0?'Failed':skipped?'Incomplete':'Passed',tests:count('tests'),pass:count('pass'),fail:count('fail'),skipped,cancelled:count('cancelled'),seconds:Math.round((Date.now()-started)/100)/10,logPath,logSha256:sha(log)}
  report.checks.push(result);console.log(JSON.stringify(result))
}
report.after=await fingerprint();report.fingerprintStable=before.hash===report.after.hash
const original=new Map(baseline.baselineFiles.map(f=>[f.path,f.sha256]))
report.changedBaselineFiles=report.after.files.filter(f=>original.has(f.path)&&original.get(f.path)!==f.sha256).map(f=>f.path)
report.removedBaselineFiles=baseline.baselineFiles.filter(f=>!report.after.files.some(a=>a.path===f.path)).map(f=>f.path)
report.addedFiles=report.after.files.filter(f=>!original.has(f.path)).map(f=>f.path)
report.status=report.fingerprintStable&&!report.changedBaselineFiles.length&&!report.removedBaselineFiles.length&&report.checks.every(c=>c.status==='Passed')?'Non-media targeted checks passed; D1 acceptance remains blocked':'Needs investigation'
report.completedAt=new Date().toISOString()
await writeFile(`${directory}/nonmedia-results.json`,JSON.stringify(report,null,2)+'\n')
if(report.status==='Needs investigation')process.exitCode=1

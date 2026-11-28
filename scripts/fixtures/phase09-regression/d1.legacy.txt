// One C02-03 acceptance run, durable per-command checkpoints; no new stage numbering.
import {spawn,execFileSync} from 'node:child_process'
import {mkdtemp,writeFile,readFile,mkdir} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
const output='docs/architecture/phase-09/d1-evidence/regression-results.json'
await mkdir(path.dirname(output),{recursive:true})
const codeFiles=execFileSync('git',['ls-files','--cached','--others','--exclude-standard','-z'],{encoding:'utf8'}).split('\0').filter(p=>/^(src\/|server\/|scripts\/|package.*\.json$|(?:vite|tsconfig).*\.(?:ts|json)$)/.test(p)).sort()
const fingerprint=createHash('sha256');for(const p of codeFiles){fingerprint.update(p);fingerprint.update(await readFile(p))}const codeHash=fingerprint.digest('hex')
let report
if(process.argv.includes('--resume')){report=JSON.parse(await readFile(output,'utf8'));if(report.codeHash!==codeHash)throw Error('Code changed since checkpoint. Start a new two-round acceptance run.')}else report={startedAt:new Date().toISOString(),codeHash,logDirectory:await mkdtemp(path.join(os.tmpdir(),'forge-d1-regression-')),rounds:[]}
const steps=[['D1',['exec','--','node','--experimental-strip-types','--test','scripts/p09-d1-output.test.mjs']],['unit',['test']],['postgres',['run','test:postgres']],['C01',['run','test:p09-c01']],['G01',['run','test:p09-c01-g01']],['C02-01-G02',['run','test:p09-c02-01']],['C02-02',['run','test:p09-c02-02']],['C02-03',['run','test:p09-c02-03']],['R1',['run','test:p09-b05-r1']],['R2',['run','test:p09-b05-r2']],['R3',['run','test:p09-b05-r3']],['R4',['run','test:p09-b05-r4']],['typecheck',['run','typecheck']],['lint',['run','lint']],['build',['run','build']],['diff-check',[]]]
for(let round=1;round<=2;round++){
 let current=report.rounds.find(r=>r.round===round);if(!current){current={round,entries:[]};report.rounds.push(current)}
 for(const [name,args]of steps){
  if(current.entries.some(e=>e.name===name&&e.exitCode===0))continue
  const started=Date.now(),command=name==='diff-check'?'git':name==='D1'?process.execPath:'npm',params=name==='diff-check'?['diff','--check']:name==='D1'?args.slice(3):args
  const child=spawn(command,params,{env:process.env,stdio:['ignore','pipe','pipe']});let log=''
  for(const stream of[child.stdout,child.stderr])stream.on('data',chunk=>{log+=chunk})
  const exitCode=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve)})
  const count=key=>{const matches=[...log.matchAll(new RegExp(`(?:ℹ |# )${key} (\\d+)`,'g'))];return matches.length?Number(matches.at(-1)[1]):null}
  const logPath=path.join(report.logDirectory,`round-${round}-${name}.log`),entry={name,command:[command,...params].join(' '),exitCode,seconds:Math.round((Date.now()-started)/100)/10,tests:count('tests'),pass:count('pass'),fail:count('fail'),skipped:count('skipped'),cancelled:count('cancelled'),logPath}
  await writeFile(logPath,log);current.entries=current.entries.filter(e=>e.name!==name);current.entries.push(entry)
  await writeFile(output,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({round,...entry}))
  if(exitCode!==0){console.error(log.slice(-6500));process.exit(1)}
 }
}
report.completedAt=new Date().toISOString();await writeFile(output,JSON.stringify(report,null,2)+'\n')

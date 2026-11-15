// Sequential, repeatable acceptance run. Raw logs stay outside the repository.
import {spawn} from 'node:child_process'
import {mkdtemp,writeFile,mkdir} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
const directory=await mkdtemp(path.join(os.tmpdir(),'forge-c02-02-regression-'))
const report={startedAt:new Date().toISOString(),logDirectory:directory,rounds:[]}
const output='docs/architecture/phase-09/c02-02-evidence/regression-results.json'
await mkdir(path.dirname(output),{recursive:true})
const steps=[['unit',['test']],['postgres',['run','test:postgres']],['C01',['run','test:p09-c01']],['G01',['run','test:p09-c01-g01']],['C02-01-G02',['run','test:p09-c02-01']],['C02-02',['run','test:p09-c02-02']],['R1',['run','test:p09-b05-r1']],['R2',['run','test:p09-b05-r2']],['R3',['run','test:p09-b05-r3']],['R4',['run','test:p09-b05-r4']],['typecheck',['run','typecheck']],['lint',['run','lint']],['build',['run','build']],['diff-check',[]]]
for(let round=1;round<=2;round++){
 const entries=[];report.rounds.push({round,entries})
 for(const [name,args] of steps){
  const started=Date.now(),command=name==='diff-check'?'git':'npm',params=name==='diff-check'?['diff','--check']:args
  const child=spawn(command,params,{env:process.env,stdio:['ignore','pipe','pipe']});let log=''
  for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{log+=chunk})
  const code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve)})
  const count=key=>{const match=log.match(new RegExp(`(?:ℹ |# )${key} (\\d+)`));return match?Number(match[1]):null}
  const entry={name,command:[command,...params].join(' '),exitCode:code,seconds:Math.round((Date.now()-started)/100)/10,tests:count('tests'),pass:count('pass'),fail:count('fail'),skipped:count('skipped'),cancelled:count('cancelled')}
  await writeFile(path.join(directory,`round-${round}-${name}.log`),log);entries.push(entry)
  await writeFile(output,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({round,...entry}))
  if(code!==0){console.error(log.slice(-5000));process.exit(1)}
 }
}
report.completedAt=new Date().toISOString();await writeFile(output,JSON.stringify(report,null,2)+'\n')

// Engineering checks for the blocked fix candidate; never calls these two full acceptance rounds.
import {spawn,execFileSync} from 'node:child_process'
import {readFile,writeFile,mkdir} from 'node:fs/promises'
import {createHash} from 'node:crypto'
const directory='docs/architecture/phase-09/d1-evidence'
await mkdir(directory,{recursive:true})
const files=execFileSync('git',['ls-files','--cached','--others','--exclude-standard','-z'],{encoding:'utf8'}).split('\0').filter(p=>/^(src\/|server\/|scripts\/|package.*\.json$|(?:vite|tsconfig).*\.(?:ts|json)$)/.test(p)).sort()
const hash=createHash('sha256');for(const file of files){hash.update(file);hash.update(await readFile(file))}
const report={startedAt:new Date().toISOString(),status:'Acceptance Blocked',codeHash:hash.digest('hex'),rounds:[],twoFullRegressions:{status:'Not Run',reason:'DP-02 target isolation/peak-memory qualification remains Blocked. The prior-version rounds are archived in regression-before-fixes.json.'},checks:[]}
const checks=[['fixes',process.execPath,['--experimental-strip-types','--test','scripts/p09-d1-fixes.test.mjs']],['D1',process.execPath,['--experimental-strip-types','--test','scripts/p09-d1-output.test.mjs']],['unit','npm',['test']],['postgres','npm',['run','test:postgres']],['R2','npm',['run','test:p09-b05-r2']],['R3','npm',['run','test:p09-b05-r3']],['typecheck','npm',['run','typecheck']],['lint','npm',['run','lint']],['build','npm',['run','build']],['diff-check','git',['diff','--check']]]
for(const[name,command,args]of checks){
 const started=Date.now(),child=spawn(command,args,{env:process.env,stdio:['ignore','pipe','pipe']});let log=''
 for(const stream of[child.stdout,child.stderr])stream.on('data',chunk=>{log+=chunk})
 const exitCode=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve)})
 const count=key=>{const matches=[...log.matchAll(new RegExp(`(?:ℹ |# )${key} (\\d+)`,'g'))];return matches.length?Number(matches.at(-1)[1]):null}
 const logPath=`${directory}/fix-${name}.log`,skipped=count('skipped')
 const entry={name,command:[command,...args].join(' '),status:exitCode!==0?'Failed':skipped?'Blocked':'Passed',exitCode,seconds:Math.round((Date.now()-started)/100)/10,tests:count('tests'),pass:count('pass'),fail:count('fail'),skipped,cancelled:count('cancelled'),logPath}
 report.checks.push(entry);await writeFile(logPath,log);await writeFile(`${directory}/regression-results.json`,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(entry))
}
const after=createHash('sha256');for(const file of files){after.update(file);after.update(await readFile(file))}
report.fingerprintVerified=report.codeHash===after.digest('hex');report.completedAt=new Date().toISOString()
await writeFile(`${directory}/regression-results.json`,JSON.stringify(report,null,2)+'\n')
if(report.checks.some(c=>c.exitCode!==0)||!report.fingerprintVerified)process.exitCode=1

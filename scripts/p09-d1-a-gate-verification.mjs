// Fresh, two-round D1 nonmedia prerequisite evidence. Never approves a gate.
import {spawn,execFileSync} from 'node:child_process'
import {readFile,writeFile,mkdir,cp,rm,mkdtemp} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
const base='docs/architecture/phase-09/d1-evidence',prefix=process.argv[2]??'a-gate'
if(!/^[a-z][a-z0-9-]*$/.test(prefix))throw Error('Use a simple evidence prefix.')
const output=`${base}/${prefix}-results.json`
const sha=b=>createHash('sha256').update(b).digest('hex')
const listed=()=>execFileSync('git',['ls-files','--cached','--others','--exclude-standard','-z'],{encoding:'utf8'}).split('\0').filter(Boolean).sort()
async function fingerprint(){const hash=createHash('sha256'),files=[];for(const p of listed().filter(p=>/^(src\/|server\/|scripts\/|package.*\.json$|(?:vite|tsconfig).*\.(?:ts|json)$)/.test(p))){const b=await readFile(p);hash.update(p);hash.update(b);files.push({path:p,sha256:sha(b)})}return{hash:hash.digest('hex'),files}}
const protectedPaths=listed().filter(p=>/^(src\/|server\/|package.*\.json$)/.test(p)||/^docs\/architecture\/phase-09\/(adr\/|(?:graph-contract|node-registry|execution-design|gd-02-output-commit-contract-draft|d1-run-output-persistence-design)\.md$)/.test(p)||(/^docs\/architecture\/phase-09\/d1-evidence\//.test(p)&&!p.startsWith(`${base}/${prefix}-`)))
async function protectedManifest(){const files=[];for(const p of protectedPaths)files.push({path:p,sha256:sha(await readFile(p))});return files}
await mkdir(base,{recursive:true})
try{await readFile(output);throw Error('Evidence already exists; preserve it before a new baseline.')}catch(e){if(e.code!=='ENOENT')throw e}
const baseline=await fingerprint(),protectedBefore=await protectedManifest()
const report={startedAt:new Date().toISOString(),scope:'Two complete applicable nonmedia prerequisite rounds; not D1 whole-package acceptance. Failures do not stop evidence collection.',environment:{node:process.version,npm:execFileSync('npm',['--version'],{encoding:'utf8'}).trim(),platform:os.platform(),release:os.release(),arch:os.arch(),timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,head:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),postgres:'Existing localhost:54330 isolated fixture DBs; server version in R2/R4 artifacts',storage:'Existing private local RustFS/S3 localhost:9000; unique fixture bucket; no media decoding or paid model'},baseline,protectedBefore,exclusions:[{name:'R3 infrastructure recovery',status:'Not Run',reason:'Existing suite starts/restarts new Docker PG/RustFS infrastructure; outside authorized nonmedia-only evidence scope. No deployment qualification claimed.'},{name:'D1 two media qualification subtests',status:'Skipped / B Blocked',reason:'Existing fail-closed resource isolation prerequisite not qualified on this macOS host. Assertions/skips unchanged.'},{name:'Promotion / AS-01–09',status:'Not Implemented / Not Run',reason:'Not authorized this round; existing storage fixtures are not Promotion evidence.'},{name:'production deployment/backup/real-provider billing',status:'Not Run',reason:'Not A prerequisite execution scope; no production environment/provider/ledger claim.'}],rounds:[]}
const save=()=>writeFile(output,JSON.stringify(report,null,2)+'\n')
await save()
const nodeTest=(...files)=>[process.execPath,['--experimental-strip-types','--test',...files]]
const npm=(script)=>['npm',[script==='test'?'test':'run',...(script==='test'?[]:[script])]]
const steps=[['A-prerequisites',nodeTest('scripts/p09-d1-a-gate.test.mjs')],['nonmedia',nodeTest('scripts/p09-d1-nonmedia.test.mjs')],['D1-fixes',nodeTest('scripts/p09-d1-fixes.test.mjs')],['D1-output',nodeTest('scripts/p09-d1-output.test.mjs')],['unit',npm('test')],['postgres',npm('test:postgres')],['C01',npm('test:p09-c01')],['G01',npm('test:p09-c01-g01')],['C02-01-G02',npm('test:p09-c02-01')],['C02-02',npm('test:p09-c02-02')],['C02-03',npm('test:p09-c02-03')],['R1',npm('test:p09-b05-r1')],['R2',npm('test:p09-b05-r2')],['R4',npm('test:p09-b05-r4')],['Chrome-C02-03',[process.execPath,['--experimental-strip-types','scripts/p09-c02-03-browser.mjs']]],['typecheck',npm('typecheck')],['lint',npm('lint')],['build',npm('build')],['syntax-test',[process.execPath,['--check','scripts/p09-d1-a-gate.test.mjs']]],['syntax-runner',[process.execPath,['--check','scripts/p09-d1-a-gate-verification.mjs']]],['diff-check',['git',['diff','--check']]]]
for(let round=1;round<=2;round++){
 const before=await fingerprint();if(before.hash!==baseline.hash)throw Error('Baseline changed; both rounds must restart under a new evidence path.')
 const current={round,startedAt:new Date().toISOString(),before,entries:[]};report.rounds.push(current);await save()
 for(const [name,[command,args]]of steps){
  if((await fingerprint()).hash!==baseline.hash)throw Error(`Code changed before ${name}; invalidate baseline.`)
  const start=Date.now(),logPath=`${base}/${prefix}-round-${round}-${name}.log`,env={...process.env,FORGE_R2_EVIDENCE_PATH:path.resolve(`${base}/${prefix}-round-${round}-R2.json`),FORGE_R4_EVIDENCE_PATH:path.resolve(`${base}/${prefix}-round-${round}-R4.json`)}
  let backup
  const browserEvidence='docs/architecture/phase-09/c02-03-evidence'
  if(name==='Chrome-C02-03'){backup=await mkdtemp(path.join(os.tmpdir(),'forge-browser-evidence-backup-'));await cp(browserEvidence,`${backup}/original`,{recursive:true})}
  let log='',exitCode,signal,chromeEvidenceDir=null,chromeEvidenceCopied=false
  try{
   const child=spawn(command,args,{env,stdio:['ignore','pipe','pipe']})
   for(const stream of[child.stdout,child.stderr])stream.on('data',chunk=>{log+=chunk})
   const timer=setTimeout(()=>child.kill('SIGTERM'),1200000)
   try{({code:exitCode,signal}=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>resolve({code,signal}))}))}finally{clearTimeout(timer)}
  }finally{
   if(backup){const fresh=`${base}/${prefix}-round-${round}-Chrome`;await mkdir(fresh,{recursive:true});const m=log.match(/Evidence: (\S+)/);chromeEvidenceDir=m?m[1]:null;if(chromeEvidenceDir){for(const file of['browser-results.json','server-desktop.png','server-narrow.png']){try{await cp(path.join(chromeEvidenceDir,file),`${fresh}/${file}`);chromeEvidenceCopied=true}catch(e){if(e.code!=='ENOENT')throw e}}}await rm(browserEvidence,{recursive:true,force:true});await cp(`${backup}/original`,browserEvidence,{recursive:true});await rm(backup,{recursive:true,force:true})}
  }
  await writeFile(logPath,log)
  const count=key=>{const matches=[...log.matchAll(new RegExp(`(?:ℹ |# )${key} (\\d+)`,'g'))];return matches.length?Number(matches.at(-1)[1]):null}
  const entry={name,command:[command,...args].join(' '),startedAt:new Date(start).toISOString(),completedAt:new Date().toISOString(),seconds:(Date.now()-start)/1000,exitCode,signal,status:exitCode===0?'Passed':'Failed',tests:count('tests'),pass:count('pass'),fail:count('fail'),skipped:count('skipped'),cancelled:count('cancelled'),skipLines:log.split('\n').filter(l=>/# (?:SKIP|Blocked:)|\bSKIP\b/.test(l)),logPath,logSha256:sha(log),codeHash:(await fingerprint()).hash,browserEvidenceDir:chromeEvidenceDir,browserEvidenceCopied:chromeEvidenceCopied}
  if(name==='Chrome-C02-03'){const m=log.match(/C02-03 Chrome checks: (\d+)/);entry.browserChecks=m?Number(m[1]):null}
  current.entries.push(entry);await save();console.log(JSON.stringify({round,...entry}))
 }
 current.after=await fingerprint();current.completedAt=new Date().toISOString();current.codeUnchanged=current.after.hash===baseline.hash;current.passed=current.codeUnchanged&&current.entries.every(e=>e.exitCode===0);await save()
}
report.protectedAfter=await protectedManifest();report.protectedUnchanged=JSON.stringify(report.protectedBefore)===JSON.stringify(report.protectedAfter)
report.after=await fingerprint();report.completedAt=new Date().toISOString();report.sameVersion=report.after.hash===baseline.hash&&report.rounds.every(r=>r.codeUnchanged)
report.conclusion=report.sameVersion&&report.protectedUnchanged&&report.rounds.every(r=>r.passed)?'Evidence passed within stated nonmedia scope; formal contract/gate approval still required.':'Blocked; inspect failing entries and explicit exclusions. No gate approved.'
await save();console.log(JSON.stringify({conclusion:report.conclusion,sameVersion:report.sameVersion,protectedUnchanged:report.protectedUnchanged,hash:baseline.hash}))
process.exitCode=report.rounds.every(r=>r.passed)&&report.protectedUnchanged&&report.sameVersion?0:1

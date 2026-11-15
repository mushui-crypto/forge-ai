import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {assertMediaIsolation} from '../server/src/modules/workflow-runtime/media-isolation.ts'
let isolation=false,monitor=false
try{await assertMediaIsolation();isolation=true}catch{}
try{const {stdout}=await promisify(execFile)('ps',['-o','rss=','-p',String(process.pid)],{timeout:500});monitor=Number(stdout.trim())>0}catch{}
console.log(JSON.stringify({at:new Date().toISOString(),platform:process.platform,arch:process.arch,monitor,isolation,mediaCapability:isolation&&monitor?'available':'disabled',status:isolation&&monitor?'Not Run':'Blocked',reason:'A passing probe is not peak-memory qualification. Decoder failure/timeout/peak tests still require the target Linux deployment.'},null,2))
process.exitCode=isolation&&monitor?0:2

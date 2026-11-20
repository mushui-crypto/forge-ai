// Recreate the demo in an isolated browser and export its current UI as SVG primitives.
import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

const chrome=[process.env.CHROME_BIN,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].find(x=>x&&existsSync(x))
if(!chrome)throw Error('Chrome not found. Set CHROME_BIN to Chrome or Chromium.')
const out=path.resolve(process.env.FORGE_FIGMA_OUT||'docs/prototypes/agent-native'), svgDir=path.join(out,'figma-svg'), previewDir=path.join(out,'preview')
await mkdir(svgDir,{recursive:true});await mkdir(previewDir,{recursive:true})
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const port=()=>new Promise((resolve,reject)=>{const s=net.createServer();s.on('error',reject);s.listen(0,'127.0.0.1',()=>{const a=s.address();s.close(()=>resolve(a.port))})})
const wait=async(fn,label)=>{for(let i=0;i<120;i++){try{const value=await fn();if(value)return value}catch{}await sleep(150)}throw Error(`Timed out: ${label}`)}
const webPort=await port(),debugPort=await port(),profile=await mkdtemp(path.join(os.tmpdir(),'forge-figma-export-'))
const base=`http://127.0.0.1:${webPort}/`
const stepNames=['解析需求与项目上下文','整理游戏规格','准备演示内容','模拟构建与验证']
const stamp='2026-11-08T00:00:00.000Z'
const makeTask=(key,intent,status,{revision=1,parentTaskId,origin}={})=>{
 const steps=stepNames.map((name,i)=>{const s=status==='succeeded'?'completed':status==='failed'?(i<2?'completed':i===2?'failed':'pending'):status==='running'?(i<2?'completed':i===2?'running':'pending'):'pending';return {name,status:s,input:i===0?intent:i<3?'前一步的模拟输出':'等待前一步',output:s==='completed'?`模拟完成：${name}`:'',attempts:s==='pending'?0:1,...(s==='failed'?{error:'演示失败，可重试此步骤'}:{})}})
 const run={id:`run-${key}`,status,steps,logs:['已确认模拟计划；未请求真实权限或产生费用。',...steps.filter(s=>s.status==='completed').map(s=>`${s.name}：完成`),...(status==='failed'?['准备演示内容：模拟失败']:[])],version:revision,failOnce:status==='failed',createdAt:stamp}
 return {id:`task-${key}`,projectId:'ashfall',intent,mode:origin?'专业资产':'快速原型',context:{name:'Ashfall',description:'一个被灰烬覆盖的奇幻世界；遗迹、旅人和古老机械共同构成探索体验。',style:'孤独、坚韧、神秘'},specification:{goal:intent,platform:'浏览器演示',assumptions:['使用本地预置素材与游戏','不调用模型或执行用户代码']},status,runs:status==='ready'?[]:[run],createdAt:stamp,revision,...(parentTaskId?{parentTaskId}:{}),...(origin?{origin}:{})}
}
const ready=makeTask('plan','制作一款横版 2D 探索游戏，守卫血量 5','ready')
const running=makeTask('running','制作一款横版 2D 探索游戏，守卫血量 5','running')
const failed=makeTask('failed','制作一款横版 2D 探索游戏，守卫血量 5','failed')
const first=makeTask('game-v1','制作一款横版 2D 探索游戏，守卫血量 5','succeeded')
const second=makeTask('game-v2','修改守卫血量 7','succeeded',{revision:2,parentTaskId:first.id})
const canvasTask=makeTask('canvas','将选中的画布对象整齐排列。','succeeded',{origin:{kind:'canvas',objectId:'concept-1',objectName:'流浪守卫',width:272,height:240}})
// Project-only fixture conversion; legacy browser keys are not touched.
const fixtureStore=tasks=>{
 const store={schemaVersion:1,tasks:[],contexts:[],plans:[],runs:[],workflowDefinitions:[],workflowRuns:[],approvals:[],changeSets:[],artifacts:[],builds:[],invocations:[],events:[]}
 for(const t of tasks){const contextId=`context-${t.id}`,planId=`plan-${t.id}`,approvalId=`approval-${t.id}`;const origin=t.origin?{objectId:t.origin.objectId,objectName:t.origin.objectName,width:t.origin.width,height:t.origin.height}:undefined;store.contexts.push({id:contextId,projectId:t.projectId,...t.context});store.plans.push({id:planId,taskId:t.id,projectId:t.projectId,steps:stepNames,createdAt:t.createdAt});const runs=t.runs.map((r,index)=>{const buildId=r.status==='succeeded'?`build-${r.id}`:undefined;if(buildId)store.builds.push({id:buildId,taskRunId:r.id,projectId:t.projectId,status:'succeeded',description:'本地预置演示，未生成真实构建文件'});return {id:r.id,taskId:t.id,projectId:t.projectId,runNumber:index+1,status:r.status,planId,steps:r.steps.map((x,i)=>({id:`${r.id}:step:${i}`,runId:r.id,projectId:t.projectId,sequence:i+1,title:x.name,type:'mock',status:x.status,input:x.input,output:x.output,attempts:x.attempts,...(x.error?{error:x.error}:{})})),workflowRunIds:[],changeSetIds:[],artifactIds:[],logs:r.logs.map((message,i)=>({id:`${r.id}:log:${i}`,taskRunId:r.id,projectId:t.projectId,at:r.createdAt,message})),approvalId,buildResultId:buildId,failOnce:r.failOnce,budgetSnapshot:{amount:0,currency:'CNY',simulated:true},createdAt:r.createdAt,startedAt:r.createdAt}});store.runs.push(...runs);store.approvals.push({id:approvalId,taskId:t.id,taskRunId:runs.at(-1)?.id,projectId:t.projectId,status:runs.length?'approved':'pending',description:'模拟执行，无网络、文件访问及费用'});store.tasks.push({id:t.id,projectId:t.projectId,title:t.intent,description:t.intent,source:origin?'canvas':'creative',mode:t.mode,contextSnapshotId:contextId,planId,runIds:runs.map(r=>r.id),latestRunId:runs.at(-1)?.id,createdAt:t.createdAt,updatedAt:t.createdAt,parentTaskId:t.parentTaskId,revision:t.revision,origin,phase:'awaiting_approval'})}
 return store
}
const exporter=await readFile('scripts/agent-native-svg-dom.js','utf8')
let vite,browser,ws
try{
 vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(webPort),'--strictPort'],{stdio:'ignore'})
 await wait(async()=>(await fetch(base)).ok,'Vite')
 const args=['--headless=new','--disable-gpu',`--remote-debugging-port=${debugPort}`,...(process.platform==='darwin'?['--use-mock-keychain']:[]),`--user-data-dir=${profile}`,base]
 if(process.platform==='linux'&&process.getuid?.()===0)args.unshift('--no-sandbox')
 browser=spawn(chrome,args,{stdio:'ignore'})
 const target=await wait(async()=>(await(await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find(t=>t.type==='page'),'Chrome')
 ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true})})
 let serial=0;const pending=new Map()
 ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(!m.id||!pending.has(m.id))return;const {resolve,reject}=pending.get(m.id);pending.delete(m.id);m.error?reject(Error(m.error.message)):resolve(m.result)})
 const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++serial;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}))})
 const evaluate=async expression=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value}
 const click=async text=>{const ok=await evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)}&&!b.disabled);if(!b)return false;b.click();return true})()`);if(!ok)throw Error(`Button not found: ${text}`);await sleep(150)}
 const label=async text=>{const ok=await evaluate(`(()=>{const b=document.querySelector('button[aria-label=${JSON.stringify(text)}]');if(!b)return false;b.click();return true})()`);if(!ok)throw Error(`Control not found: ${text}`);await sleep(150)}
 await call('Page.enable');await call('Runtime.enable');await call('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false})
 // Freeze only the local mock timer so snapshots of running and failed states are reproducible.
 await call('Page.addScriptToEvaluateOnNewDocument',{source:`(()=>{const original=window.setInterval;window.setInterval=(fn,ms,...args)=>ms===700?0:original(fn,ms,...args)})()`})
 await wait(()=>evaluate(`location.origin===${JSON.stringify(base.slice(0,-1))} && document.readyState==='complete' && !!document.querySelector('.app-shell')`),'initial app')
 let sequence=0
 const screen=async(route,tasks)=>{await evaluate(`localStorage.removeItem('forge-agent-tasks-v1');localStorage.setItem('forge-execution-v1',${JSON.stringify(JSON.stringify(fixtureStore(tasks)))});localStorage.setItem('forge-current-project','ashfall')`);const marker=++sequence;await call('Page.navigate',{url:`${base}?figma-export=${marker}#${route}`});await wait(()=>evaluate(`location.search.includes('figma-export=${marker}') && document.readyState==='complete' && !!document.querySelector('.app-shell,.canvas-workspace')`),route);await sleep(300)}
 const save=async(name)=>{await evaluate('window.scrollTo(0,0)');await evaluate(exporter);const svg=await evaluate(`window.forgeAgentNativeSvg(${JSON.stringify(name)})`);await writeFile(path.join(svgDir,`${name}.svg`),svg);const height=await evaluate('Math.max(900,document.documentElement.scrollHeight)');const shot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width:1440,height,scale:1}});await writeFile(path.join(previewDir,`${name}.png`),Buffer.from(shot.data,'base64'));console.log(`${name}: 1440 × ${height}`)}
 await screen('creative',[]);await save('01-creative-empty')
 await screen('creative',[ready]);await save('02-plan-approval')
 await screen('creative',[running]);await save('03-task-running')
 await screen('creative',[failed]);await save('04-task-failed')
 await screen('creative',[first]);await save('05-game-preview-v1')
 await screen('creative',[second,first]);await save('06-game-preview-v2')
 await screen('workflow',[failed,first]);await save('07-workflow-execution')
 await screen('dashboard',[second,ready,first]);await save('08-project-dashboard')
 await screen('context',[second,ready,first]);await save('09-project-context')
 await screen('review',[ready,first]);await save('10-review-approval')
 await screen('export',[second,first]);await save('11-export-builds')
 await screen('canvas',[canvasTask]);await click('流浪守卫');await label('创作 Agent');await save('12-canvas-agent-result')
 await click('应用演示副本并保存资产');await click('Assets');await wait(()=>evaluate(`!![...document.querySelectorAll('button.asset-card')].find(b=>b.innerText.includes('流浪守卫 · 演示副本'))`),'saved asset');const assetClicked=await evaluate(`(()=>{const b=[...document.querySelectorAll('button.asset-card')].find(b=>b.innerText.includes('流浪守卫 · 演示副本'));b?.click();return !!b})()`);if(!assetClicked)throw Error('Asset not found');await sleep(200);await save('13-asset-task-source')
 console.log(`Exported SVG and PNG to ${out}`)
}finally{ws?.close();browser?.kill();vite?.kill();await sleep(250);await rm(profile,{recursive:true,force:true})}

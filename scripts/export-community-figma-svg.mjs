// Export standard SVG shapes and text from the running community demo.
// Requires a local Chrome DevTools session and Vite server; see the prototype README.
import { readFile, mkdir, writeFile } from 'node:fs/promises'
const base=process.env.FORGE_DEMO_URL || 'http://127.0.0.1:5174/'
const cdp=process.env.FORGE_CDP_URL || 'http://127.0.0.1:9223'
const out='docs/prototypes/community-v1.3/figma-svg'
await mkdir(out,{recursive:true})
const target=await fetch(`${cdp}/json/new?${encodeURIComponent(base+'#community')}`,{method:'PUT'}).then(r=>r.json())
const ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject});let serial=0;const pending=new Map()
ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){const {resolve,reject}=pending.get(m.id);pending.delete(m.id);m.error?reject(new Error(JSON.stringify(m.error))):resolve(m.result)}}
const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++serial;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}))})
const evaluate=async expression=>{const result=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);return result.result.value}
const pause=()=>new Promise(r=>setTimeout(r,200))
const click=async text=>{if(!await evaluate(`(()=>{const e=[...document.querySelectorAll('button')].find(e=>e.innerText.trim()===${JSON.stringify(text)});if(!e)return false;e.click();return true})()`))throw Error(`Button not found: ${text}`);await pause()}
const card=async text=>{if(!await evaluate(`(()=>{const e=[...document.querySelectorAll('.community-card')].find(e=>e.innerText.includes(${JSON.stringify(text)}));if(!e)return false;e.click();return true})()`))throw Error(`Work not found: ${text}`);await pause()}
const input=async(selector,value)=>evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});const p=e instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(p,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}))})()`)
const exporter=await readFile('scripts/community-svg-dom.js','utf8')
const exportScreen=async name=>{await evaluate('window.scrollTo(0,0)');await pause();await evaluate(exporter);const svg=await evaluate(`window.forgeCommunitySvg(${JSON.stringify(name)})`);await writeFile(`${out}/${name}.svg`,svg);console.log(`${name}.svg (${Math.round(svg.length/1024)} KB)`)}
try {
 await call('Page.enable');await call('Runtime.enable');await call('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});await call('Page.navigate',{url:base+'#community'});await new Promise(r=>setTimeout(r,1200))
 await exportScreen('01-community-home')
 await card('边境机甲');await exportScreen('02-free-work-detail');await click('免费复用');await exportScreen('03-create-copy')
 await click('返回');await click('返回社区');await card('流浪守卫');await exportScreen('04-paid-work-detail');await click('购买复用权益');await exportScreen('05-purchase-confirmation')
 await click('返回作品');await click('发现作品');await click('发布作品');await exportScreen('06-publish-select')
 await evaluate(`document.querySelector('[aria-label="作品成果"]').click()`);await pause();await evaluate(`document.querySelector('[role="option"]').click()`);await input('textarea','用于游戏场景的成果与制作说明。');await click('下一步');await exportScreen('07-publish-settings');await click('下一步');await exportScreen('08-publish-review')
 await click('我的资源');await exportScreen('09-my-resources');await click('作品管理');await exportScreen('10-work-management');await click('创作者主页');await exportScreen('13-creator-profile');await click('作品管理');await click('查看平台处理状态');await exportScreen('11-unavailable');await click('返回社区');await card('森林旅人');await evaluate(`document.querySelector('[aria-label="举报作品"]').click()`);await pause();await exportScreen('12-report')
} finally {ws.close();await fetch(`${cdp}/json/close/${target.id}`).catch(()=>{})}

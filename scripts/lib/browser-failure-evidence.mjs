import {readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'

const limit=256
// This schema deliberately excludes URLs, selectors, text, error messages and CDP payloads.
const fields=['id','method','phase','duration','status','category','count','mono','visibility','focus','trusted','prevented','tag','retry','disabled','x','y','width','height','hit','consumer','documentEpoch','navigationType','present','complete','widthOne','heightPositive','controlPresent','busy','focused','context','sourceEpoch','cdpMono','nodeStart','nodeEnd','rendererEpoch','retried','loading','urlPresent','imageFailed','attempt']
const kinds=new Set(['cdp','network','point','sign-http','handler-enter','handler-exit','resource-effect','pointerdown','pointerup','click','keydown','keyup','focusin','focusout','visibilitychange','freeze','resume','document-start','navigation','image-state','image-load','image-error','pageshow','pagehide','context-created','context-destroyed','contexts-cleared','clock-sync','vite-reload','vite-update','react-commit','state-enqueued','retry-state-enqueued'])
const strings=new Set(['Input.dispatchKeyEvent','Input.dispatchMouseEvent','Input.insertText','send','reply','error','timeout','request','response','signing','object','visible','hidden','prerender','board','other','composer','cover','navigate','reload','back_forward','commit'])
export function createBrowserEvidence(){
 const records=[],stages={}
 let documents=0,lastEpoch,navigationCommits=0,reloads=0,viteReloads=0,viteUpdates=0
 return {
  record(kind,data={}){
   if(!kinds.has(kind))return
   if(['handler-enter','state-enqueued','retry-state-enqueued','react-commit','resource-effect','image-load','image-state'].includes(kind)){const consumer=['board','composer','cover'].includes(data.consumer)?data.consumer:'other';const key=consumer+':'+kind;stages[key]=(stages[key]??0)+1}
   if(kind==='document-start'&&typeof data.documentEpoch==='number'&&data.documentEpoch!==lastEpoch){documents++;lastEpoch=data.documentEpoch;if(data.navigationType==='reload')reloads++}
   if(kind==='navigation'&&data.phase==='commit')navigationCommits++
   if(kind==='vite-reload')viteReloads++
   if(kind==='vite-update')viteUpdates++
   const row={time:Date.now(),nodeMono:performance.now(),kind}
   for(const key of fields){
    const value=data[key]
    if(typeof value==='boolean'||(typeof value==='number'&&Number.isFinite(value)))row[key]=value
    else if(typeof value==='string'&&(strings.has(value)||(key==='tag'&&/^[A-Z]{1,20}$/.test(value))))row[key]=value
   }
   records.push(row);if(records.length>limit)records.shift()
  },
  snapshot:()=>records.slice(),
  summary:()=>({documents,navigationCommits,reloads,viteReloads,viteUpdates,stages:{...stages}}),
 }
}
export async function withBrowserFailureEvidence(run,{directory=process.env.FORGE_W01_EVIDENCE_DIR??join(tmpdir(),'forge-browser-failures'),signal}={}){
 const evidence=createBrowserEvidence()
 let saved=false
 const save=()=>{
  if(saved)return
  saved=true
  // Synchronous only on failure, including node:test cancellation/timeout.
  try{
   mkdirSync(directory,{recursive:true})
   const path=join(directory,`interaction-${process.pid}-${Date.now()}.json`)
   writeFileSync(path,JSON.stringify({version:1,limit,summary:evidence.summary(),records:evidence.snapshot()},null,2),{mode:0o600})
   console.error('browser failure evidence:',path)
  }catch{console.error('browser failure evidence could not be written')}
 }
 signal?.addEventListener('abort',save,{once:true})
 try{return await run(evidence)}catch(error){save();throw error}
 finally{signal?.removeEventListener('abort',save)}
}

// Installed before navigation. No DOM text/HTML, input values or URL/query is read.
export const browserEvidenceScript=`(()=>{
 const emit=(kind,data={})=>{const mono=performance.now();globalThis.__forgeEvidence(JSON.stringify({kind,data:{documentEpoch:performance.timeOrigin,sourceEpoch:performance.timeOrigin+mono,mono,visibility:document.visibilityState,focus:document.hasFocus(),...data}}))};
 emit('document-start',{navigationType:performance.getEntriesByType('navigation')[0]?.type});
 for(const kind of ['pageshow','pagehide'])window.addEventListener(kind,()=>emit(kind));
 const states=new Map();
 globalThis.__forgeImagePredicate=(consumer,image,control)=>{
  const state={consumer,present:Boolean(image),complete:Boolean(image?.complete),widthOne:image?.naturalWidth===1,heightPositive:Boolean(image?.naturalHeight>0),controlPresent:Boolean(control),busy:control?.getAttribute('aria-busy')==='true',disabled:Boolean(control?.disabled),focused:Boolean(control&&document.activeElement===control)};
  const serialized=JSON.stringify(state);if(states.get(consumer)!==serialized){states.set(consumer,serialized);emit('image-state',state)}
  return image?.naturalWidth===1;
 };
 for(const type of ['load','error'])document.addEventListener(type,event=>{const image=event.target;if(image?.tagName==='IMG')emit('image-'+type,{consumer:image.closest('.director-image-choice')?'composer':image.closest('.pp-task-card')?'board':'cover',complete:image.complete,widthOne:image.naturalWidth===1,heightPositive:image.naturalHeight>0})},true);
 globalThis.__forgeMaterialMarker=(kind,consumer,data={})=>emit(kind,{consumer,...data});
 for(const kind of ['pointerdown','pointerup','click','keydown','keyup','focusin','focusout','visibilitychange','freeze','resume'])document.addEventListener(kind,event=>{
  const target=event.target instanceof Element?event.target:null;
  const r=target?.getBoundingClientRect();const hit=r?document.elementFromPoint(r.x+r.width/2,r.y+r.height/2):null;
  emit(kind,{trusted:event.isTrusted,prevented:event.defaultPrevented,tag:target?.tagName,retry:target?.hasAttribute('data-image-retry')??false,disabled:Boolean(target?.disabled),x:r?.x,y:r?.y,width:r?.width,height:r?.height,hit:Boolean(target&&hit&&target.contains(hit))});
 },{capture:true,passive:true});
})()`

/** Test-build-only entry markers; no production source or runtime dependency. */
export function materialEvidencePlugin(){
 return {name:'material-failure-evidence',enforce:'pre',transform(source,id){
  if(id==='\0item35-runtime')return source+`\nif(import.meta.hot){globalThis.__forgeViteEvidenceReady=true;import.meta.hot.on('vite:beforeFullReload',()=>globalThis.__forgeMaterialMarker?.('vite-reload','other'));import.meta.hot.on('vite:beforeUpdate',()=>globalThis.__forgeMaterialMarker?.('vite-update','other'))}`
 },load(id){
  if(!id.endsWith('/src/server-mode/MaterialThumbnail.tsx')&&!id.endsWith('/src/app/service-access/material-preview.ts'))return
  const source=readFileSync(id,'utf8')
  if(id.split('?')[0].endsWith('/src/server-mode/MaterialThumbnail.tsx')){
   const needle='onClick={()=>{restoreRetryFocus.current=true;setRetried(true);preview.retry()}}'
   if(!source.includes(needle)||!source.includes("const preview=useMaterialResource(projectId,materialId,'thumbnail',visible)")||!source.includes('useEffect,'))throw Error('MaterialThumbnail evidence insertion point changed')
   const consumer="materialId==='board-image'?'board':materialId==='composer-image'?'composer':'cover'"
   return source.replace('useEffect,','useLayoutEffect, useEffect,').replace("const preview=useMaterialResource(projectId,materialId,'thumbnail',visible)",`const preview=useMaterialResource(projectId,materialId,'thumbnail',visible)\n useLayoutEffect(()=>{(globalThis as any).__forgeMaterialMarker?.('react-commit',${consumer},{retried,loading:preview.loading,urlPresent:Boolean(preview.url),imageFailed:preview.imageFailed})})`).replace(needle,`onClick={()=>{(globalThis as any).__forgeMaterialMarker?.('handler-enter',materialId==='board-image'?'board':materialId==='composer-image'?'composer':'cover');try{restoreRetryFocus.current=true;setRetried(true);preview.retry();(globalThis as any).__forgeMaterialMarker?.('state-enqueued',${consumer})}finally{(globalThis as any).__forgeMaterialMarker?.('handler-exit',materialId==='board-image'?'board':materialId==='composer-image'?'composer':'cover')}}}`)
  }
  if(id.split('?')[0].endsWith('/src/app/service-access/material-preview.ts')){
   const needle='if(!enabled||!projectId||!materialId){'
   if(!source.includes(needle)||!source.includes('setAttempt(value=>value+1)'))throw Error('Material effect evidence insertion point changed')
   return source.replace('setAttempt(value=>value+1)',`setAttempt(value=>value+1);(globalThis as any).__forgeMaterialMarker?.('retry-state-enqueued',materialId==='board-image'?'board':materialId==='composer-image'?'composer':'cover')`).replace(needle,`(globalThis as any).__forgeMaterialMarker?.('resource-effect',materialId==='board-image'?'board':materialId==='composer-image'?'composer':'cover',{attempt});${needle}`)
  }
 }}
}

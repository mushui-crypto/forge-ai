import {readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'

const limit=256
// This schema deliberately excludes URLs, selectors, text, error messages and CDP payloads.
const fields=['id','method','phase','duration','status','category','count','mono','visibility','focus','trusted','prevented','tag','retry','disabled','x','y','width','height','hit','consumer','documentEpoch','navigationType','present','complete','widthOne','heightPositive','controlPresent','busy','focused']
const kinds=new Set(['cdp','network','point','sign-http','handler-enter','handler-exit','resource-effect','pointerdown','pointerup','click','keydown','keyup','focusin','focusout','visibilitychange','freeze','resume','document-start','navigation','image-state','image-load','image-error','pageshow','pagehide'])
const strings=new Set(['Input.dispatchKeyEvent','Input.dispatchMouseEvent','Input.insertText','send','reply','error','timeout','request','response','signing','object','visible','hidden','prerender','board','other','composer','cover','navigate','reload','back_forward','commit'])
export function createBrowserEvidence(){
 const records=[]
 let documents=0,lastEpoch,navigationCommits=0,reloads=0
 return {
  record(kind,data={}){
   if(!kinds.has(kind))return
   if(kind==='document-start'&&typeof data.documentEpoch==='number'&&data.documentEpoch!==lastEpoch){documents++;lastEpoch=data.documentEpoch;if(data.navigationType==='reload')reloads++}
   if(kind==='navigation'&&data.phase==='commit')navigationCommits++
   const row={time:Date.now(),kind}
   for(const key of fields){
    const value=data[key]
    if(typeof value==='boolean'||(typeof value==='number'&&Number.isFinite(value)))row[key]=value
    else if(typeof value==='string'&&(strings.has(value)||(key==='tag'&&/^[A-Z]{1,20}$/.test(value))))row[key]=value
   }
   records.push(row);if(records.length>limit)records.shift()
  },
  snapshot:()=>records.slice(),
  summary:()=>({documents,navigationCommits,reloads}),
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
 const emit=(kind,data={})=>globalThis.__forgeEvidence(JSON.stringify({kind,data:{documentEpoch:performance.timeOrigin,mono:performance.now(),visibility:document.visibilityState,focus:document.hasFocus(),...data}}));
 emit('document-start',{navigationType:performance.getEntriesByType('navigation')[0]?.type});
 for(const kind of ['pageshow','pagehide'])window.addEventListener(kind,()=>emit(kind));
 const states=new Map();
 globalThis.__forgeImagePredicate=(consumer,image,control)=>{
  const state={consumer,present:Boolean(image),complete:Boolean(image?.complete),widthOne:image?.naturalWidth===1,heightPositive:Boolean(image?.naturalHeight>0),controlPresent:Boolean(control),busy:control?.getAttribute('aria-busy')==='true',disabled:Boolean(control?.disabled),focused:Boolean(control&&document.activeElement===control)};
  const serialized=JSON.stringify(state);if(states.get(consumer)!==serialized){states.set(consumer,serialized);emit('image-state',state)}
  return image?.naturalWidth===1;
 };
 for(const type of ['load','error'])document.addEventListener(type,event=>{const image=event.target;if(image?.tagName==='IMG')emit('image-'+type,{consumer:image.closest('.director-image-choice')?'composer':image.closest('.pp-task-card')?'board':'cover',complete:image.complete,widthOne:image.naturalWidth===1,heightPositive:image.naturalHeight>0})},true);
 globalThis.__forgeMaterialMarker=(kind,consumer)=>emit(kind,{consumer});
 for(const kind of ['pointerdown','pointerup','click','keydown','keyup','focusin','focusout','visibilitychange','freeze','resume'])document.addEventListener(kind,event=>{
  const target=event.target instanceof Element?event.target:null;
  const r=target?.getBoundingClientRect();const hit=r?document.elementFromPoint(r.x+r.width/2,r.y+r.height/2):null;
  emit(kind,{trusted:event.isTrusted,prevented:event.defaultPrevented,tag:target?.tagName,retry:target?.hasAttribute('data-image-retry')??false,disabled:Boolean(target?.disabled),x:r?.x,y:r?.y,width:r?.width,height:r?.height,hit:Boolean(target&&hit&&target.contains(hit))});
 },{capture:true,passive:true});
})()`

/** Test-build-only entry markers; no production source or runtime dependency. */
export function materialEvidencePlugin(){
 return {name:'material-failure-evidence',enforce:'pre',load(id){
  if(!id.endsWith('/src/server-mode/MaterialThumbnail.tsx')&&!id.endsWith('/src/app/service-access/material-preview.ts'))return
  const source=readFileSync(id,'utf8')
  if(id.split('?')[0].endsWith('/src/server-mode/MaterialThumbnail.tsx')){
   const needle='onClick={()=>{restoreRetryFocus.current=true;setRetried(true);preview.retry()}}'
   if(!source.includes(needle))throw Error('MaterialThumbnail evidence insertion point changed')
   return source.replace(needle,`onClick={()=>{(globalThis as any).__forgeMaterialMarker?.('handler-enter',materialId==='board-image'?'board':materialId==='composer-image'?'composer':'cover');try{restoreRetryFocus.current=true;setRetried(true);preview.retry()}finally{(globalThis as any).__forgeMaterialMarker?.('handler-exit',materialId==='board-image'?'board':materialId==='composer-image'?'composer':'cover')}}}`)
  }
  if(id.split('?')[0].endsWith('/src/app/service-access/material-preview.ts')){
   const needle='if(!enabled||!projectId||!materialId){'
   if(!source.includes(needle))throw Error('Material effect evidence insertion point changed')
   return source.replace(needle,`(globalThis as any).__forgeMaterialMarker?.('resource-effect',materialId==='board-image'?'board':materialId==='composer-image'?'composer':'cover');${needle}`)
  }
 }}
}

export type CanvasOutputRequest = { sourceId:string; targetId?:string; retryRunId?:string; replaceRunId?:string; expectedCanvasRevision?:number; x:number; y:number }

export type CanvasGeneration = {
 type:'image'|'text'
 sourceObjectId?:string
 targetObjectId?:string
 targetLifetime?:string
 referenceSourceId?:string
 replaceRunId?:string
 nodePrompt?:string
 emptySlot?:{x:number;y:number;width:number;height:number}
 slots:{x:number;y:number;width:number;height:number}[]
}

export function canvasImageSize(ratio:number){
 return {width:Math.round(320*Math.min(1,ratio)),height:Math.round(320/Math.max(1,ratio))}
}

export function reserveCanvasGeneration(type:CanvasGeneration['type'],count:number,occupied:CanvasGeneration['slots'],ratio=1):CanvasGeneration{
 const {width,height}=type==='image'?canvasImageSize(ratio):{width:320,height:150}
 const gap=24,columns=Math.min(2,count)
 const footprint={width:columns*(width+gap)-gap,height:Math.ceil(count/columns)*(height+gap)-gap}
 const overlaps=(x:number,y:number)=>occupied.some(box=>x<box.x+box.width&&x+footprint.width>box.x&&y<box.y+box.height&&y+footprint.height>box.y)
 let index=0
 const origin=()=>({x:index%2*(footprint.width+gap),y:Math.floor(index/2)*(footprint.height+gap)})
 while(overlaps(origin().x,origin().y))index++
 const {x,y}=origin()
 const slot=(i:number)=>({x:x+i%columns*(width+gap),y:y+Math.floor(i/columns)*(height+gap),width,height})
 return {type,slots:Array.from({length:count},(_,i)=>slot(i)),...(count===3?{emptySlot:slot(3)}:{})}
}

export type CanvasGenerationCandidate={id:string;name:string;materialId:string;slotIndex?:number}
export type CanvasGenerationRun={runId:string;generation:CanvasGeneration;candidates?:CanvasGenerationCandidate[]|null;ready:boolean;interrupted:boolean}

export function parseCanvasRatio(value:unknown){
 if(typeof value!=='string'||!/^\d{1,4}:\d{1,4}$/.test(value))return null
 const [w,h]=value.split(':').map(Number)
 const ratio=w/h
 return ratio>=.25&&ratio<=4?ratio:null
}

export function readCanvasOutputDraft(content:unknown):{type:CanvasGeneration['type'];prompt:string}|null{
 if(!content||typeof content!=='object'||!('outputDraft' in content))return null
 const draft=content.outputDraft
 if(!draft||typeof draft!=='object'||!('type' in draft)||!('prompt' in draft)||
   (draft.type!=='image'&&draft.type!=='text')||typeof draft.prompt!=='string')return null
 return {type:draft.type,prompt:draft.prompt}
}

export type CanvasFixedInputs={canvasRevision:number;sources:{id:string;revision:number}[]}

export type CanvasNodeRun = {
 sourcesUpdated?:boolean
 referenceSourceId?:string|null
 applied?:{runId:string;type:CanvasGeneration['type'];prompt:string;inputs?:CanvasFixedInputs}
 runId:string
 targetId:string
 state:'queued'|'running'|'paused'|'failed'|'cancelled'|'outcome_unknown'|'completed'
}

export function canvasGenerationInput(content:{text?:unknown;material?:unknown},type:CanvasGeneration['type']){
 const text=typeof content.text==='string'?content.text.trim().slice(0,2000):''
 const material=content.material
 const image=type==='image'&&material&&typeof material==='object'&&'id' in material&&typeof material.id==='string'&&
  'mediaType' in material&&typeof material.mediaType==='string'&&['image/png','image/jpeg','image/webp'].includes(material.mediaType)
  ?material.id:undefined
 return {text,image}
}

export function isCanvasGenerationNode(content:unknown){
 return Boolean(readCanvasOutputDraft(content)||
  (content&&typeof content==='object'&&'generationNode' in content&&content.generationNode===true))
}

type CanvasReferenceNode={id:string;references?:readonly {objectId?:string}[]}

export function closesCanvasReferenceCycle(objects:ReadonlyMap<string,CanvasReferenceNode>,sourceId:string,targetId:string){
 const pending=[targetId]
 const visited=new Set<string>()
 while(pending.length){
  const id=pending.pop()!
  if(id===sourceId)return true
  if(visited.has(id))continue
  visited.add(id)
  for(const ref of objects.get(id)?.references??[]){
   if(ref.objectId&&!visited.has(ref.objectId))pending.push(ref.objectId)
  }
 }
 return false
}

export function canvasNodeLifetime(content:unknown){
 return content&&typeof content==='object'&&'generationLifetime' in content&&typeof content.generationLifetime==='string'
  ?content.generationLifetime:undefined
}

export function resolveCanvasGenerationSources<T extends {id:string}>(
 sources:readonly T[],type:CanvasGeneration['type'],
 read:(source:T)=>{text?:unknown;material?:unknown;outputDraft?:unknown},
 selectedReferenceId?:string,
){
 let referenceMaterialId:string|undefined
 return [...sources].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0).map(source=>{
  const content=read(source)
  const waiting=Boolean(readCanvasOutputDraft(content))
  const input=canvasGenerationInput(content,type)
  const reference=waiting||referenceMaterialId||(selectedReferenceId&&source.id!==selectedReferenceId)?undefined:input.image
  if(reference)referenceMaterialId=reference
  return {source,waiting,text:waiting?'':input.text,reference,unusedImage:Boolean(!waiting&&input.image&&!reference)}
 })
}

export function readCanvasReferenceSelection(content:unknown){
 return content&&typeof content==='object'&&'referenceSourceId' in content&&typeof content.referenceSourceId==='string'
  ?content.referenceSourceId:undefined
}

export const CANVAS_GENERATIONS_REFRESH_EVENT = 'forge-canvas-generations-refresh'

export function hasActiveCanvasGenerations(
 runs:readonly Pick<CanvasGenerationRun,'ready'|'interrupted'>[],
 nodeRuns:readonly Pick<CanvasNodeRun,'state'>[] = [],
): boolean {
 return runs.some(run=>!run.ready&&!run.interrupted)||
  nodeRuns.some(run=>run.state==='queued'||run.state==='running')
}

export function notifyCanvasGenerationsChanged(projectId:string,canvasId:string){
 if(typeof window==='undefined')return
 window.dispatchEvent(new CustomEvent(CANVAS_GENERATIONS_REFRESH_EVENT,{detail:{projectId,canvasId}}))
}

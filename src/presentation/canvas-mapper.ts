import { canvasHierarchy } from '../infrastructure/repository/canvas-hierarchy.ts'
import type {CanvasObject as DomainCanvasObject} from '../infrastructure/repository/domain.ts'
import type {Json} from '../infrastructure/repository/contract.ts'
import type {MaterialRef} from '../infrastructure/material/material-storage.ts'
import type {PersistedSequenceFrames, SequenceFacing, SequenceMode, SequenceDirection, SequencePerspective} from '../game/sequence-frame-pipeline.ts'
import type {CollisionMode} from '../game/playable-world.ts'

/** The view model keeps the existing canvas vocabulary while persistence stays on the frozen domain contract. */
export const canvasTextPurposes = [
 { value: 'none', label: '普通便签' },
 { value: 'story', label: '剧情描述' },
 { value: 'character', label: '角色描述' },
] as const
export type CanvasTextPurpose = typeof canvasTextPurposes[number]['value']
const isTextBackground = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)

export const canvasTextDefaultSize = 16
export const canvasTextWeights = ['normal', '500', '600', 'bold'] as const
export const canvasTextFonts = [
 {value:'default',label:'Noto Sans SC',family:'"Noto Sans SC", sans-serif'},
 {value:'system',label:'系统字体',family:'system-ui, sans-serif'},
 {value:'serif',label:'Georgia',family:'Georgia, serif'},
 {value:'mono',label:'Courier New',family:'"Courier New", monospace'},
] as const
export const canvasTextVerticalAlignments = ['top', 'middle', 'bottom'] as const
export function normalizeCanvasTextMetric(value: number, kind: 'lineHeight' | 'letterSpacing'): number {
 const [min, max] = kind === 'lineHeight' ? [1, 1024] : [-100, 100]
 return Math.round(Math.max(min, Math.min(max, value)) * 100) / 100
}
export const canvasTextAlignments = ['left', 'center', 'right'] as const
export function normalizeCanvasTextSize(value: number): number {
 return Math.round(Math.max(1, Math.min(512, value)))
}

export type ImageFillMode = 'fill'|'fit'|'crop'|'tile'
export type ImageCrop = {x:number;y:number;width:number;height:number;aspect:number}
const imageFillModes:readonly ImageFillMode[]=['fill','fit','crop','tile']
function readImageCrop(value:unknown):ImageCrop|undefined{
 const {x,y,width,height,aspect}=record(value)
 if(typeof x!=='number'||typeof y!=='number'||typeof width!=='number'||typeof height!=='number'||typeof aspect!=='number')return
 if(![x,y,width,height,aspect].every(Number.isFinite)||x<-.000001||y<-.000001||width<=0||height<=0||aspect<=0||x+width>1.000001||y+height>1.000001)return
 return {x,y,width,height,aspect}
}

const sequenceDirections=new Set<string>(['front','front_right','right','back_right','back','back_left','left','front_left'])
function readSequenceFrames(value:unknown):PersistedSequenceFrames|undefined{
 const r=record(value)
 if(typeof r.anchorId!=='string'||!r.anchorId)return
 const actionsRecord=record(r.actions)
 const actions:PersistedSequenceFrames['actions']={}
 for(const [key,entry] of Object.entries(actionsRecord)){
  const e=record(entry)
  if(Array.isArray(e.frameIds)){
   const frameIds=e.frameIds.filter((id):id is string=>typeof id==='string'&&id.length>0)
   actions[key]={frameIds,frameCount:typeof e.frameCount==='number'?e.frameCount:frameIds.length}
  }
 }
 if(!Object.keys(actions).length)return
 const pivot=record(r.pivot)
 const frameWidth=typeof r.frameWidth==='number'&&Number.isFinite(r.frameWidth)?r.frameWidth:128
 const frameHeight=typeof r.frameHeight==='number'&&Number.isFinite(r.frameHeight)?r.frameHeight:128
 return {
  anchorId:r.anchorId,
  perspective:r.perspective==='topdown'?'topdown':'side',
  facing:r.facing==='left'?'left':'right',
  frameWidth,
  frameHeight,
  pivot:{
   x:typeof pivot.x==='number'&&Number.isFinite(pivot.x)?pivot.x:Math.round(frameWidth/2),
   y:typeof pivot.y==='number'&&Number.isFinite(pivot.y)?pivot.y:frameHeight-Math.max(2,Math.round(frameHeight*0.04)),
  },
  actions,
  ...(r.mode==='2d'||r.mode==='2.5d'?{mode:r.mode as SequenceMode}:{}),
  ...(typeof r.direction==='string'?{direction:r.direction as SequenceDirection}:{}),
  ...(()=>{
   // Directional frames are keyed "direction:action"; keep the direction list so playback and the viewer survive a reload.
   const listed=Array.isArray(r.directions)?r.directions.filter((value):value is SequenceDirection=>typeof value==='string'&&sequenceDirections.has(value)):[]
   const derived=[...new Set(Object.keys(actions).map(key=>key.split(':')[0]!).filter(value=>sequenceDirections.has(value)))] as SequenceDirection[]
   const directions=listed.length?listed:derived
   return directions.length?{directions}:{}
  })(),
  ...(typeof r.jobId==='string'&&r.jobId.length<=128?{jobId:r.jobId}:{}),
  ...(typeof r.spriteSheetAssetId==='string'?{spriteSheetAssetId:r.spriteSheetAssetId}:{}),
  ...(typeof r.spriteSheetMaterialId==='string'?{spriteSheetMaterialId:r.spriteSheetMaterialId}:{}),
  ...(typeof r.spriteSheetRef==='string'?{spriteSheetRef:r.spriteSheetRef}:{}),
  updatedAt:typeof r.updatedAt==='string'?r.updatedAt:new Date(0).toISOString(),
 }
}

export type CanvasObjectView={id:string;revision?:number;name:string;caption:string;group:'reference'|'concept'|'note'|'text';x:number;y:number;width:number;height:number;image?:string;legacyImage?:string;imageFillMode?:ImageFillMode;imageCrop?:ImageCrop;imageRatioLocked?:boolean;imageTileX?:number;imageTileY?:number;text?:string;gameHtml?:string;shape?:'rectangle'|'ellipse'|'pen';fillHidden?:boolean;fillRemoved?:boolean;strokeHidden?:boolean;strokeRemoved?:boolean;strokeOpacity?:number;strokePosition?:'inside'|'center'|'outside';shapeFill?:string;shapeFillOpacity?:number;shapeStroke?:string;shapeStrokeWidth?:number;cornerRadius?:number;pathPoints?:{x:number;y:number}[];textMode?:'canvas';textSizing?:'auto-height'|'fixed';textFontSize?:number;textFont?:typeof canvasTextFonts[number]['value'];textLineHeight?:number;textLetterSpacing?:number;textVerticalAlign?:typeof canvasTextVerticalAlignments[number];textFontWeight?:typeof canvasTextWeights[number];textAlign?:typeof canvasTextAlignments[number];textBackground?:string|null;textFillColor?:string;textFillOpacity?:number;textFillHidden?:boolean;textFillRemoved?:boolean;textPurpose?:CanvasTextPurpose;opacity:number;parentId?:string|null;container?:'group'|'frame';rotation?:number;flippedX?:boolean;flippedY?:boolean;hidden?:boolean;locked?:boolean;result?:boolean;source?:string;playPerspective?:SequencePerspective;playFacing?:SequenceFacing;collisionMode?:CollisionMode;sequenceFrames?:PersistedSequenceFrames;domainSource?:DomainCanvasObject['source'];domainKind?:DomainCanvasObject['kind'];domainContent?:Json;material?:MaterialRef;materialStatus?:'loading'|'ready'|'missing'|'invalid';references?:DomainCanvasObject['references']}
export function resolveSnapshotIds(objects:CanvasObjectView[],aliases:Record<string,string>):CanvasObjectView[]{
 return objects.map(object=>{
  const id=aliases[object.id]??object.id
  const parentId=object.parentId?(aliases[object.parentId]??object.parentId):object.parentId
  const references=object.references?.some(ref=>ref.objectId&&aliases[ref.objectId])
   ?object.references.map(ref=>ref.objectId&&aliases[ref.objectId]?{...ref,objectId:aliases[ref.objectId]}:ref)
   :object.references
  return id===object.id&&parentId===object.parentId&&references===object.references?object:{...object,id,parentId,references}
 })
}

const groups={reference:'reference',concept:'result',note:'text',text:'text'} as const
function record(value:unknown):Record<string,unknown>{if(value&&typeof value==='object'&&!Array.isArray(value))return value as Record<string,unknown>;return {}}
export function canvasObjectView(object:DomainCanvasObject,image?:string,materialStatus?:CanvasObjectView['materialStatus']):CanvasObjectView{
 const content=record(object.content),group=object.kind==='text'?(content.textMode==='canvas'?'text':'note'):object.kind==='reference'?'reference':'concept'
 const material=content.material&&typeof content.material==='object'&&!Array.isArray(content.material)?content.material as MaterialRef:undefined
 const legacyImage=typeof content.image==='string'&&!/^(blob:|data:)/.test(content.image)?content.image:undefined
 const pathPoints=Array.isArray(content.pathPoints)?content.pathPoints.filter((point):point is {x:number;y:number}=>!!point&&typeof point==='object'&&typeof (point as {x?:unknown}).x==='number'&&typeof (point as {y?:unknown}).y==='number'):undefined
 return {...canvasHierarchy(object),id:object.id,revision:object.revision,name:typeof content.name==='string'?content.name:group==='note'?'便笺':'画布对象',caption:typeof content.caption==='string'?content.caption:'',group,x:object.position.x,y:object.position.y,width:object.size.width,height:object.size.height,image:material?image:undefined,legacyImage,imageFillMode:imageFillModes.find(mode=>mode===content.imageFillMode),imageCrop:readImageCrop(content.imageCrop),
   imageRatioLocked:typeof content.imageRatioLocked==='boolean'?content.imageRatioLocked:undefined,
   imageTileX:typeof content.imageTileX==='number'&&Number.isFinite(content.imageTileX)?content.imageTileX:undefined,
   imageTileY:typeof content.imageTileY==='number'&&Number.isFinite(content.imageTileY)?content.imageTileY:undefined,text:typeof content.text==='string'?content.text:undefined,gameHtml:typeof content.gameHtml==='string'?content.gameHtml:undefined,shape:content.shape==='rectangle'||content.shape==='ellipse'||content.shape==='pen'?content.shape:undefined,fillHidden:typeof content.fillHidden==='boolean'?content.fillHidden:undefined,fillRemoved:typeof content.fillRemoved==='boolean'?content.fillRemoved:undefined,strokeHidden:typeof content.strokeHidden==='boolean'?content.strokeHidden:undefined,strokeRemoved:typeof content.strokeRemoved==='boolean'?content.strokeRemoved:undefined,strokeOpacity:typeof content.strokeOpacity==='number'?content.strokeOpacity:undefined,strokePosition:content.strokePosition==='inside'||content.strokePosition==='center'||content.strokePosition==='outside'?content.strokePosition:undefined,shapeFill:typeof content.shapeFill==='string'?content.shapeFill:undefined,shapeFillOpacity:typeof content.shapeFillOpacity==='number'?content.shapeFillOpacity:undefined,shapeStroke:typeof content.shapeStroke==='string'?content.shapeStroke:undefined,shapeStrokeWidth:typeof content.shapeStrokeWidth==='number'?content.shapeStrokeWidth:undefined,cornerRadius:typeof content.cornerRadius==='number'?content.cornerRadius:undefined,pathPoints,textMode:content.textMode==='canvas'?'canvas':undefined,textBackground:content.textBackground===null||isTextBackground(content.textBackground)?content.textBackground:undefined,
   flippedX:content.flippedX===true||undefined,flippedY:content.flippedY===true||undefined,
   textFontSize:typeof content.textFontSize==='number'&&Number.isFinite(content.textFontSize)?normalizeCanvasTextSize(content.textFontSize):undefined,
   textFont:canvasTextFonts.find(font=>font.value===content.textFont)?.value,
   textLineHeight:typeof content.textLineHeight==='number'&&Number.isFinite(content.textLineHeight)?normalizeCanvasTextMetric(content.textLineHeight,'lineHeight'):undefined,
   textLetterSpacing:typeof content.textLetterSpacing==='number'&&Number.isFinite(content.textLetterSpacing)?normalizeCanvasTextMetric(content.textLetterSpacing,'letterSpacing'):undefined,
   textVerticalAlign:canvasTextVerticalAlignments.find(align=>align===content.textVerticalAlign),
   textFontWeight:canvasTextWeights.find(weight=>weight===content.textFontWeight),
   textAlign:canvasTextAlignments.find(align=>align===content.textAlign),
   textSizing:content.textSizing==='auto-height'||content.textSizing==='fixed'?content.textSizing:undefined,
   textFillColor:isTextBackground(content.textFillColor)?content.textFillColor:undefined,
   textFillOpacity:typeof content.textFillOpacity==='number'&&Number.isFinite(content.textFillOpacity)?Math.min(100,Math.max(0,content.textFillOpacity)):undefined,
   textFillHidden:content.textFillHidden===true||undefined,textFillRemoved:content.textFillRemoved===true||undefined,textPurpose:canvasTextPurposes.find(purpose=>purpose.value===content.textPurpose)?.value,opacity:typeof content.opacity==='number'?content.opacity:100,rotation:typeof content.rotation==='number'&&Number.isFinite(content.rotation)?content.rotation:undefined,hidden:content.hidden===true||undefined,locked:content.locked===true||undefined,result:content.result===true,source:typeof content.source==='string'?content.source:undefined,playPerspective:content.playPerspective==='side'||content.playPerspective==='topdown'?content.playPerspective:undefined,playFacing:content.playFacing==='left'||content.playFacing==='right'?content.playFacing:undefined,collisionMode:content.collisionMode==='background'||content.collisionMode==='solid'?content.collisionMode:undefined,sequenceFrames:readSequenceFrames(content.sequenceFrames),domainSource:object.source,domainKind:object.kind,domainContent:object.content,material,materialStatus:material?materialStatus??'loading':undefined,references:object.references}
}
export function canvasObjectInput(view:CanvasObjectView):Omit<DomainCanvasObject,'id'|'projectId'|'documentId'|'revision'>{
 const base=view.domainContent&&typeof view.domainContent==='object'&&!Array.isArray(view.domainContent)?view.domainContent:{}
 const content:Record<string,Json>={...base,name:view.name,caption:view.caption,opacity:view.opacity,result:view.result===true}
 delete content.image
 if(view.text!==undefined)content.text=view.text
 if(view.gameHtml!==undefined)content.gameHtml=view.gameHtml
 if(view.shape)content.shape=view.shape
 for(const key of ['fillHidden','fillRemoved','strokeHidden','strokeRemoved','strokeOpacity','strokePosition'] as const){
  if(view[key]!==undefined)content[key]=view[key]
 }
 for(const key of ['imageFillMode','imageCrop','imageRatioLocked','imageTileX','imageTileY'] as const){
  if(view[key]===undefined)delete content[key]
  else content[key]=view[key]
 }
 if(view.shapeFill)content.shapeFill=view.shapeFill
 if(view.shapeFillOpacity!==undefined)content.shapeFillOpacity=view.shapeFillOpacity
 if(view.shapeStroke)content.shapeStroke=view.shapeStroke
 if(view.shapeStrokeWidth!==undefined)content.shapeStrokeWidth=view.shapeStrokeWidth
 if(view.cornerRadius!==undefined)content.cornerRadius=view.cornerRadius
 if(view.pathPoints)content.pathPoints=view.pathPoints.map(point=>({x:point.x,y:point.y}))
 if(view.textMode)content.textMode=view.textMode
 for(const key of ['textFontSize','textFont','textLineHeight','textLetterSpacing','textVerticalAlign','textFontWeight','textAlign','textSizing','textFillColor','textFillOpacity','textFillHidden','textFillRemoved'] as const){
  if(view[key]===undefined)delete content[key]
  else content[key]=view[key]
 }
 if(view.textBackground===null||isTextBackground(view.textBackground))content.textBackground=view.textBackground
 else delete content.textBackground
 if(view.textPurpose)content.textPurpose=view.textPurpose
 if(view.source!==undefined)content.source=view.source
 if(view.parentId)content.parentId=view.parentId
 else delete content.parentId
 if(view.container)content.container=view.container
 if(view.rotation!==undefined)content.rotation=view.rotation
 for(const key of ['flippedX','flippedY'] as const){
  if(view[key])content[key]=true
  else delete content[key]
 }
 if(view.hidden!==undefined)content.hidden=view.hidden
 if(view.locked!==undefined)content.locked=view.locked
 if(view.playPerspective)content.playPerspective=view.playPerspective
 else delete content.playPerspective
 if(view.playFacing)content.playFacing=view.playFacing
 else delete content.playFacing
 if(view.collisionMode)content.collisionMode=view.collisionMode
 else delete content.collisionMode
 if(view.sequenceFrames)content.sequenceFrames=view.sequenceFrames as unknown as Json
 else delete content.sequenceFrames
 if(view.material)content.material=view.material
 const kind=view.domainKind??groups[view.group]
 const outputContent=view.domainContent!==undefined&&(view.domainContent===null||typeof view.domainContent!=='object'||Array.isArray(view.domainContent))?view.domainContent:content
 return {kind,position:{x:view.x,y:view.y},size:{width:view.width,height:view.height},content:outputContent,references:view.references??[],source:view.domainSource??{kind:'manual'}}
}

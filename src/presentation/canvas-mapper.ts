import type {CanvasObject as DomainCanvasObject} from '../infrastructure/repository/domain.ts'
import type {Json} from '../infrastructure/repository/contract.ts'
import type {MaterialRef} from '../infrastructure/material/material-storage.ts'

/** The view model keeps the existing canvas vocabulary while persistence stays on the frozen domain contract. */
export type CanvasObjectView={id:string;name:string;caption:string;group:'reference'|'concept'|'note'|'text';x:number;y:number;width:number;height:number;image?:string;legacyImage?:string;text?:string;shape?:'rectangle'|'ellipse'|'pen';shapeFill?:string;shapeFillOpacity?:number;shapeStroke?:string;shapeStrokeWidth?:number;cornerRadius?:number;pathPoints?:{x:number;y:number}[];textMode?:'canvas';opacity:number;result?:boolean;source?:string;domainSource?:DomainCanvasObject['source'];domainKind?:DomainCanvasObject['kind'];domainContent?:Json;material?:MaterialRef;materialStatus?:'loading'|'ready'|'missing'|'invalid';references?:DomainCanvasObject['references']}
const groups={reference:'reference',concept:'result',note:'text',text:'text'} as const
function record(value:unknown):Record<string,unknown>{if(value&&typeof value==='object'&&!Array.isArray(value))return value as Record<string,unknown>;return {}}
export function canvasObjectView(object:DomainCanvasObject,image?:string,materialStatus?:CanvasObjectView['materialStatus']):CanvasObjectView{
 const content=record(object.content),group=object.kind==='text'?(content.textMode==='canvas'?'text':'note'):object.kind==='reference'?'reference':'concept'
 const material=content.material&&typeof content.material==='object'&&!Array.isArray(content.material)?content.material as MaterialRef:undefined
 const legacyImage=typeof content.image==='string'&&!/^(blob:|data:)/.test(content.image)?content.image:undefined
 const pathPoints=Array.isArray(content.pathPoints)?content.pathPoints.filter((point):point is {x:number;y:number}=>!!point&&typeof point==='object'&&typeof (point as {x?:unknown}).x==='number'&&typeof (point as {y?:unknown}).y==='number'):undefined
 return {id:object.id,name:typeof content.name==='string'?content.name:group==='note'?'便笺':'画布对象',caption:typeof content.caption==='string'?content.caption:'',group,x:object.position.x,y:object.position.y,width:object.size.width,height:object.size.height,image:material?image:undefined,legacyImage,text:typeof content.text==='string'?content.text:undefined,shape:content.shape==='rectangle'||content.shape==='ellipse'||content.shape==='pen'?content.shape:undefined,shapeFill:typeof content.shapeFill==='string'?content.shapeFill:undefined,shapeFillOpacity:typeof content.shapeFillOpacity==='number'?content.shapeFillOpacity:undefined,shapeStroke:typeof content.shapeStroke==='string'?content.shapeStroke:undefined,shapeStrokeWidth:typeof content.shapeStrokeWidth==='number'?content.shapeStrokeWidth:undefined,cornerRadius:typeof content.cornerRadius==='number'?content.cornerRadius:undefined,pathPoints,textMode:content.textMode==='canvas'?'canvas':undefined,opacity:typeof content.opacity==='number'?content.opacity:100,result:content.result===true,source:typeof content.source==='string'?content.source:undefined,domainSource:object.source,domainKind:object.kind,domainContent:object.content,material,materialStatus:material?materialStatus??'loading':undefined,references:object.references}
}
export function canvasObjectInput(view:CanvasObjectView):Omit<DomainCanvasObject,'id'|'projectId'|'documentId'|'revision'>{
 const base=view.domainContent&&typeof view.domainContent==='object'&&!Array.isArray(view.domainContent)?view.domainContent:{}
 const content:Record<string,Json>={...base,name:view.name,caption:view.caption,opacity:view.opacity,result:view.result===true}
 delete content.image
 if(view.text!==undefined)content.text=view.text
 if(view.shape)content.shape=view.shape
 if(view.shapeFill)content.shapeFill=view.shapeFill
 if(view.shapeFillOpacity!==undefined)content.shapeFillOpacity=view.shapeFillOpacity
 if(view.shapeStroke)content.shapeStroke=view.shapeStroke
 if(view.shapeStrokeWidth!==undefined)content.shapeStrokeWidth=view.shapeStrokeWidth
 if(view.cornerRadius!==undefined)content.cornerRadius=view.cornerRadius
 if(view.pathPoints)content.pathPoints=view.pathPoints.map(point=>({x:point.x,y:point.y}))
 if(view.textMode)content.textMode=view.textMode
 if(view.source!==undefined)content.source=view.source
 if(view.material)content.material=view.material
 const kind=view.domainKind??groups[view.group]
 const outputContent=view.domainContent!==undefined&&(view.domainContent===null||typeof view.domainContent!=='object'||Array.isArray(view.domainContent))?view.domainContent:content
 return {kind,position:{x:view.x,y:view.y},size:{width:view.width,height:view.height},content:outputContent,references:view.references??[],source:view.domainSource??{kind:'manual'}}
}

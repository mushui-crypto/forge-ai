import type {CanvasObjectView} from './canvas-mapper.ts'
import type {ArtifactSource} from '../infrastructure/repository/domain.ts'

export function canvasAgentTaskCommand(input:{projectId:string;documentId:string;object:CanvasObjectView;intent:string}){
 const {projectId,documentId,object}=input
 const context={name:object.name,caption:object.caption,kind:object.group,content:object.text??null,image:object.legacyImage??(object.image&&!/^(blob:|data:)/.test(object.image)?object.image:null),material:object.material??null,opacity:object.opacity,result:object.result===true,source:object.source??null,position:{x:object.x,y:object.y},size:{width:object.width,height:object.height},references:object.references??[]}
 const source:ArtifactSource={kind:'canvas',canvasDocumentId:documentId,canvasObjectId:object.id}
 const assetVersionIds=(object.references??[]).flatMap(reference=>reference.versionId?[reference.versionId]:[])
 return {projectId,intent:`${input.intent.trim()}\n\nCanvasObject context: ${JSON.stringify(context)}`,initiator:'canvas' as const,source,assetVersionIds}
}

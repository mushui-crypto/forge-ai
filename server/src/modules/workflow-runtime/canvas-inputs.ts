import type { DbExecutor } from '../../persistence/postgres.ts'
import type { CanvasObject, WorkflowDefinitionV2 } from '../../../../src/infrastructure/repository/domain.ts'
import { readWorkflowBinding } from '../../../../src/infrastructure/repository/workflow-binding.ts'
import { CanvasExecutionGuardError } from './canvas-binding.ts'
import { safeNodeValue } from './executor.ts'

type Image = {kind:'material';materialId:string;sha256:string;byteLength:number;mediaType:string;simulation:boolean}
export type CanvasInput = {nodeId:string;portId:string;objectId:string;value:string|Image}

export async function captureCanvasInputs(db:DbExecutor,projectId:string,canvasId:string,graph:WorkflowDefinitionV2,selected:string[],lock=false,
  includesPort?:(nodeId:string,portId:string)=>boolean):Promise<CanvasInput[]>{
  const invalid=(message:string):never=>{throw new CanvasExecutionGuardError(422,'INVALID_CANVAS_INPUT',message)}
  const result:CanvasInput[]=[]
  const {rows}=await db.query<{payload:CanvasObject}>('SELECT payload FROM canvas_objects WHERE project_id=$1 AND document_id=$2 ORDER BY id',[projectId,canvasId])
  const objects=rows.map(row=>row.payload)
  const byId=new Map(objects.map(object=>[object.id,object]))
  for(const source of objects){
    for(const ref of source.references){
      const link=ref.workflowInput
      if(!link||link.definitionId!==graph.id||!selected.includes(link.nodeId)||includesPort&&!includesPort(link.nodeId,link.portId))continue
      const target=ref.objectId?byId.get(ref.objectId):undefined
      const binding=target?readWorkflowBinding(target):null
      const port=graph.nodes.find(node=>node.id===link.nodeId)?.inputs.find(port=>port.id===link.portId)
      if(!binding||binding.workflowDefinitionId!==graph.id||binding.nodeId!==link.nodeId||!port||source.id===target?.id)
        return invalid('画布输入连线已失效，请重新连接。')
      const multipleText=port.multiple&&port.dataType==='text@1'&&
        graph.nodes.some(node=>node.id===link.nodeId&&node.registryVersion?.endsWith('-canvas-output-v1'))
      if(result.some(input=>input.nodeId===link.nodeId&&input.portId===link.portId&&(!multipleText||input.objectId===source.id))||
        !multipleText&&graph.edges.some(edge=>edge.relationType==='data'&&edge.to.nodeId===link.nodeId&&edge.to.portId===link.portId&&selected.includes(edge.from.nodeId)))
        return invalid('该输入端口已有数据来源。')
      const content=source.content as {text?:unknown;material?:{id?:string};container?:string}|null
      let value:CanvasInput['value']
      if(!content||content.container)return invalid('来源图层不可用。')
      if(port.dataType==='text@1'&&typeof content.text==='string'&&content.text.trim()&&Buffer.byteLength(content.text)<=1024*1024&&safeNodeValue(content.text)){
        value=content.text
      }else if(port.dataType==='material.image@1'&&content.material?.id){
        const id=content.material.id
        const {rows:[material]}=await db.query<{storage_key:string;sha256:string;size_bytes:string;media_type:string;state:string;simulation:boolean}>(
          "SELECT storage_key,sha256,size_bytes,payload->>'mediaType' media_type,payload->>'storageState' state, COALESCE(payload->'mock'='true'::jsonb,false) simulation FROM material_metadata WHERE project_id=$1 AND material_id=$2"+(lock?' FOR UPDATE':''),[projectId,id])
        if(!material?.storage_key||!['image/png','image/jpeg'].includes(material.media_type)||
          !['verified','referenced'].includes(material.state)||! /^[a-f0-9]{64}$/.test(material.sha256)||Number(material.size_bytes)<1||Number(material.size_bytes)>50*1024*1024)
          return invalid('来源图片不可用，请选择已保存的图片。')
        value={kind:'material',materialId:id,sha256:material.sha256,byteLength:Number(material.size_bytes),mediaType:material.media_type,simulation:material.simulation}
      }else return invalid('来源内容与输入端口类型不匹配。')
      result.push({nodeId:link.nodeId,portId:link.portId,objectId:source.id,value})
      if(result.length>100)return invalid('单次运行最多支持 100 条画布输入。')
    }
  }
  return result
}

import {uploadProjectMaterial} from '@/app/service-access/project-material-upload'
import type {ReferencedObject} from '@/components/canvas/AgentComposer'
import {readCanvasOutputDraft} from '@/infrastructure/repository/canvas-generation'
import type {CanvasObject} from '@/infrastructure/repository/domain'
import {canvasObjectView} from '@/presentation/canvas-mapper'

export function directorCanvasImages(objects:CanvasObject[]):ReferencedObject[]{
  return objects.flatMap(object=>{
    if(object.id.startsWith('draft:')||readCanvasOutputDraft(object.content)||(object.kind!=='image'&&object.kind!=='reference'))return []
    const {name,material,hidden}=canvasObjectView(object)
    if(hidden||!material?.id||material.mock||!['image/png','image/jpeg','image/webp'].includes(material.mediaType??''))return []
    return [{id:object.id,name,materialId:material.id,kind:'image',source:'canvas'}]
  })
}

export async function uploadDirectorReference(projectId:string,file:File):Promise<ReferencedObject>{
  const material=await uploadProjectMaterial(`/api/v1/projects/${encodeURIComponent(projectId)}`,file,file.name,crypto.randomUUID())
  if(!material.materialId||!('storageState' in material)||!['verified','referenced'].includes(String(material.storageState)))throw Error('参考图未通过验证。')
  return {name:file.name,kind:'image',source:'upload',materialId:material.materialId}
}

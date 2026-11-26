import {apiClient} from '@/api/client'
import {invalidateCanvasResourceCache} from './canvas-resources'
import type {WorkflowImageInput} from '@/infrastructure/repository/domain'
import {uploadProjectMaterial} from './project-material-upload'

export const workflowInputImageTypes = ['image/png', 'image/jpeg', 'image/webp']
export type WorkflowInputImageUpload = {file:File; key:string}

export async function uploadWorkflowInputImage(project:`/api/v1/${string}`, {file,key}:WorkflowInputImageUpload):Promise<WorkflowImageInput> {
  const material=await uploadProjectMaterial(project,file,file.name,key)
  const saved=await apiClient.post<{asset:{id:string};version:{id:string}}>(`${project}/assets`,{
    name:(material.originalFileName||file.name).slice(0,160),type:'image',materialId:material.materialId,source:{kind:'manual'},
    specification:{usage:'Workflow Input',visualStyle:'',target:{width:null,height:null,format:null,engine:null},constraints:[],referenceAssetIds:[]},
  },key)
  const projectId=project.match(/^\/api\/v1\/projects\/([^/]+)$/)?.[1]
  if(projectId)invalidateCanvasResourceCache(decodeURIComponent(projectId))
  return {assetId:saved.asset.id,versionId:saved.version.id}
}

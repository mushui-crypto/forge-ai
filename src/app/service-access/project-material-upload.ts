import {apiClient} from '@/api/client'
import type {MaterialMetadata} from '@/infrastructure/material/material-storage'

export async function uploadProjectMaterial(project:`/api/v1/${string}`, file:Blob, fileName:string, key:string) {
  const storage=`${project}/storage/uploads` as const
  const upload=await apiClient.post<{uploadId:string;uploadUrl?:string;headers:Record<string,string>;material?:MaterialMetadata}>(
    storage,{fileName,mediaType:file.type,sizeBytes:file.size},key)
  if(upload.material)return upload.material
  if(!upload.uploadUrl)throw new Error('无法开始文件上传。')
  const response=await fetch(upload.uploadUrl,{method:'PUT',headers:upload.headers,body:file,signal:AbortSignal.timeout(60_000)})
  // Completion verifies the bytes even when a retry finds the same uploaded object.
  if(!response.ok&&response.status!==412)throw new Error('文件上传失败，请重试。')
  const completed=await apiClient.post<{material:MaterialMetadata}>(`${storage}/${encodeURIComponent(upload.uploadId)}/complete`,{},key)
  return completed.material
}

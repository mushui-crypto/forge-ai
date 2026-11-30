import {committedInlineText} from './outputs.ts'
import {StorageError} from '../storage/service.ts'
import type {Pool} from 'pg'
import {AuthorizationService} from '../authorization/service.ts'
import {createStorageProviderFromEnvironment} from '../storage/provider.ts'
import {byteSha256} from '../../shared/byte-sha256.ts'
import {decodeOutputImage} from './media.ts'

export async function readOutputContent(db:Pick<Pool,'query'>,projectId:string,executionId:string,outputId:string,actorId:string,authorized?:()=>Promise<void>,preview=false){
  const auth=new AuthorizationService(),role=await auth.authorizeProject(db,actorId,projectId,'workflow.read')
  const unavailable=()=>Object.assign(new Error('Output content is unavailable.'),{status:404,code:'NOT_FOUND'})
  if(role!=='owner'&&role!=='editor')throw unavailable()
  const row=(await db.query(`SELECT s.*,a.outputs,a.binding,m.storage_key,m.payload material FROM workflow_output_slots s JOIN workflow_node_attempts a ON a.project_id=s.project_id AND a.node_run_id=s.node_run_id AND a.attempt=s.attempt AND a.state='succeeded' LEFT JOIN material_metadata m ON m.project_id=s.project_id AND m.material_id=s.material_id WHERE s.project_id=$1 AND s.execution_id=$2 AND s.output_id=$3`,[projectId,executionId,outputId])).rows[0]
  if(!row)throw unavailable()
  if(row.data_type==='text@1'){
    const value=committedInlineText(row)
    if(value===undefined)throw new StorageError(422,'INVALID_OUTPUT','Text Output content is unavailable.')
    return {outputId,value:preview?value.slice(0,220):value}
  }
  if(!row.material_id){const port=row.binding.manifest.outputs.find((p:{id:string})=>p.id===row.port_id),value=row.outputs[row.port_id];const item=port?.multiple?value[row.item_index]:value;return {outputId,value:preview&&typeof item==='string'?item.slice(0,220):item}}
  // Release the request authorization transaction before object I/O.
  await authorized?.()
  const provider=createStorageProviderFromEnvironment()
  try{
    if(!provider||!row.storage_key||!['verified','referenced'].includes(row.material?.storageState))throw Error()
    const bytes=await provider.readObject(row.storage_key,50*1024*1024)
    if(bytes.byteLength!==Number(row.byte_length)||byteSha256(bytes)!==row.sha256)throw Error()
    const decoded=await decodeOutputImage(bytes,undefined,preview)
    if(preview)return {outputId,mediaType:'image/webp',encoding:'base64',content:decoded.thumbnail}
    return{outputId,mediaType:row.media_type,encoding:'base64',content:Buffer.from(bytes).toString('base64')}
  }catch{throw Object.assign(new Error('Output media could not be verified.'),{status:409,code:'OUTPUT_UNAVAILABLE'})}finally{provider?.close()}
}

import {randomUUID} from 'node:crypto'
import type {PoolClient} from 'pg'
import type {CanvasObject} from '../../../../src/infrastructure/repository/domain.ts'
import {StorageError} from '../storage/service.ts'
import {byteSha256} from '../../shared/byte-sha256.ts'

export type CardRef = {executionId:string|null;outputId:string}
const imageTypes=['image/png','image/jpeg','image/webp','image/gif']
const unavailable=()=>new StorageError(422,'CANVAS_OUTPUT_UNAVAILABLE','Choose saved images or text from this canvas.')

export async function captureCanvasOutputs(client:PoolClient,projectId:string,canvasId:string,revision:number,ids:string[]):Promise<CardRef[]>{
  const document=await client.query('SELECT revision FROM canvas_documents WHERE project_id=$1 AND id=$2 FOR SHARE',[projectId,canvasId])
  if(!document.rowCount)throw new StorageError(404,'NOT_FOUND','Canvas not found.')
  if(document.rows[0].revision!==revision)throw new StorageError(409,'CANVAS_REVISION_CONFLICT','Reload the canvas and select the results again.')
  const {rows}=await client.query<{payload:CanvasObject}>(`
    SELECT o.payload FROM unnest($3::text[]) WITH ORDINALITY requested(id,position)
    JOIN canvas_objects o ON o.project_id=$1 AND o.document_id=$2 AND o.id=requested.id ORDER BY requested.position`,[projectId,canvasId,ids])
  if(rows.length!==ids.length)throw unavailable()
  const result:CardRef[]=[]
  for(const {payload:object} of rows){
    const content=object.content as {text?:string;material?:{id?:string};container?:string}|null
    if(!content||content.container)throw unavailable()
    let text=object.kind==='text'&&typeof content.text==='string'?content.text:null
    let materialId=content.material?.id??null
    let assetId:string|null=null,versionId:string|null=null
    for(const ref of object.references){
      if(!ref.assetId||!ref.versionId)continue
      const {rows:[version]}=await client.query(`
        SELECT v.material_ref FROM asset_versions v JOIN assets a ON a.project_id=v.project_id AND a.id=v.asset_id
        WHERE v.project_id=$1 AND v.asset_id=$2 AND v.id=$3 AND a.payload->>'deletedAt' IS NULL FOR KEY SHARE OF v`,[projectId,ref.assetId,ref.versionId])
      if(!version||materialId&&materialId!==version.material_ref.id)continue
      materialId=version.material_ref.id
      assetId=ref.assetId;versionId=ref.versionId
      break
    }
    if(object.source.workflowExecutionId&&materialId&&!versionId){
      const {rows:[slot]}=await client.query(`
        SELECT output_id FROM workflow_output_slots WHERE project_id=$1 AND execution_id=$2 AND material_id=$3 ORDER BY output_id LIMIT 1`,
        [projectId,object.source.workflowExecutionId,materialId])
      if(slot){result.push({executionId:object.source.workflowExecutionId,outputId:slot.output_id});continue}
    }
    const {rows:[material]}=materialId?await client.query(`
      SELECT sha256,size_bytes,storage_key,payload FROM material_metadata WHERE project_id=$1 AND material_id=$2 FOR KEY SHARE`,
      [projectId,materialId]):{rows:[]}
    const mime=material?.payload.mediaType??'text/plain'
    if(materialId&&(!material||!['verified','referenced'].includes(material.payload.storageState)))throw unavailable()
    if(material&&mime==='text/plain')text=typeof material.payload.content==='string'?material.payload.content:null
    const bytes=text!==null?Buffer.from(text):null
    if(bytes?bytes.length>1024*1024||mime!=='text/plain':!imageTypes.includes(mime)||!material?.storage_key||
      !/^[a-f0-9]{64}$/.test(material.sha256)||Number(material.size_bytes)<1||Number(material.size_bytes)>50*1024*1024)throw unavailable()
    if(bytes&&material&&(material.sha256!==byteSha256(bytes)||Number(material.size_bytes)!==bytes.length))throw unavailable()
    await client.query(`
      INSERT INTO workflow_output_card_canvas_sources
        (project_id,id,canvas_id,object_id,object_revision,asset_id,asset_version_id,material_id,media_type,inline_text,sha256,size_bytes,simulation)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
      ON CONFLICT (project_id,canvas_id,object_id,object_revision) DO NOTHING`,
      [projectId,randomUUID(),canvasId,object.id,object.revision,assetId,versionId,materialId,mime,text,
        bytes?byteSha256(bytes):material.sha256,bytes?.length??material.size_bytes,material?.payload.mock===true])
    const {rows:[source]}=await client.query('SELECT id FROM workflow_output_card_canvas_sources WHERE project_id=$1 AND canvas_id=$2 AND object_id=$3 AND object_revision=$4',[projectId,canvasId,object.id,object.revision])
    result.push({executionId:null,outputId:source.id})
  }
  return result
}

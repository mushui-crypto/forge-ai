import type {DbExecutor} from '../../persistence/postgres.ts'

export async function eligibleWorkflowImages(db:DbExecutor,projectId:string,canvasId:string) {
  const {rows}=await db.query<{objectId:string;materialId:string}>(`
    SELECT o.id "objectId",m.material_id "materialId" FROM canvas_objects o
    JOIN material_metadata m ON m.project_id=o.project_id AND m.material_id=o.payload->'content'->'material'->>'id'
    WHERE o.project_id=$1 AND o.document_id=$2 AND o.payload->>'kind'='image'
      AND coalesce(o.payload->'content'->>'container','')=''
      AND m.storage_key<>'' AND m.payload->>'mediaType' IN ('image/png','image/jpeg')
      AND m.payload->>'storageState' IN ('verified','referenced')
      AND m.sha256 ~ '^[a-f0-9]{64}$' AND m.size_bytes BETWEEN 1 AND 52428800`,[projectId,canvasId])
  return rows
}

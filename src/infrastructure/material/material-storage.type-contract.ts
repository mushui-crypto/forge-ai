import type {MaterialMetadata,MaterialStorage} from './material-storage.ts'

const metadataContract={
 projectId:'project',materialId:'material-id',uri:'forge-material:///p/project/material-id',originalFileName:null,
 mediaType:'image/png',sizeBytes:4,sha256:'0'.repeat(64),actual:{width:1,height:1,format:'png',sizeBytes:4},mock:false,state:'temporary',createdAt:'2026-01-01T00:00:00.000Z',
} satisfies MaterialMetadata
type MaterialSaveInput=Parameters<MaterialStorage['save']>[0]
const saveContract={projectId:'project',actorId:'actor',idempotencyKey:'key',bytes:new Blob(['x']),fileName:null,mediaType:null,mock:false} satisfies MaterialSaveInput
// @ts-expect-error filename is required so it participates in the save payload hash.
const missingFileName:MaterialSaveInput={projectId:'project',actorId:'actor',idempotencyKey:'key',bytes:new Blob(['x']),mediaType:null,mock:false}
void metadataContract;void saveContract;void missingFileName

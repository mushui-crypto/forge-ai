import type { IdScope } from '../identity/id-types.ts'
export type Json = null | boolean | number | string | Json[] | {[key:string]:Json}
export type ProjectCommandOperation = {
  readonly id:string;readonly targetProjectId:string;readonly service:string;readonly operationName:string;readonly actorId:string;readonly idempotencyKey:string;readonly payloadHash:string;readonly input:Json
  readonly targets:readonly {readonly repository:'project_directory'|'project'|'canvas'|'material'|'asset'|'task'|'workflow'|'review'|'export';readonly aggregateId:string}[]
  state:'prepared'|'domain_committed'|'completed'|'aborted';domainReceiptOperationId:string|null;resultSnapshot:Json|null;readonly createdAt:string
} & ({readonly commandScope:{readonly kind:'global'};readonly projectId:null}|{readonly commandScope:{readonly kind:'project';readonly projectId:string};readonly projectId:string})
export type ProjectCommandReceipt = Readonly<{operationId:string;commandScope:Readonly<{kind:'project';projectId:string}>;projectId:string;service:string;operationName:string;idempotencyKey:string;payloadHash:string;resultSnapshot:Json;committedAt:string}>
export type GlobalCommandReceipt = Readonly<{operationId:string;commandScope:Readonly<{kind:'global'}>;projectId:null;service:string;operationName:string;idempotencyKey:string;payloadHash:string;resultSnapshot:Json;committedAt:string}>
export type CommandReceipt=ProjectCommandReceipt|GlobalCommandReceipt
export type WriteBatch<T,R extends CommandReceipt=ProjectCommandReceipt>={projectId:string;aggregateId:string;expectedRevision:number|null;receipt:R;records:T[];deleteIds?:string[]}
export type Page<T>={items:T[];nextCursor:string|null}
export type JournalQuery={scope:IdScope;operationId:string}
export type JournalKey={scope:IdScope;service:string;operationName:string;idempotencyKey:string}

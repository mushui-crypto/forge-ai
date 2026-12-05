import {StorageFailure} from '../database/database.ts'
import {contractError,fail,ok,type AsyncResult} from '../result/result.ts'
import type {CommandReceipt,GlobalCommandReceipt,Page,WriteBatch} from './contract.ts'
import type {Project,ProjectContext,GameSpecification} from './domain.ts'
import {allStores,boundary,createRow,err,isDate,isString,lookupReceipt,lookupRevision,projectScope,replay,requireAllocated,requireJournal,validateReceipt,type AggregateRow,type RepositoryConfig} from './shared.ts'
import {same} from '../../shared/value-identity.ts'
type ProjectData={project:Project;context:ProjectContext;gameSpec:GameSpecification|null}
type Directory={revision:number;entries:{projectId:string;createOperationId:string}[]}
type DirRow={id:'directory';data:Directory;receipts:GlobalCommandReceipt[];receiptRevisions:Record<string,number>}
export function createProjectRepository(config:RepositoryConfig){
 const {db,guard,context}=config
 return {
  getCommandReceipt:(q:{projectId:string;aggregateId:string;operationId:string})=>lookupReceipt<ProjectData>(config,'projects',q),
  getRevision:(q:{projectId:string;aggregateId:string})=>lookupRevision<ProjectData>(config,'projects',q),
  async get(q:{projectId:string}):AsyncResult<ProjectData>{const r=await db.transaction(['projects'],'readonly',tx=>tx.get<AggregateRow<ProjectData>>('projects',q.projectId));if(!r.ok)return r;return r.value?ok(r.value.data):fail(contractError('NOT_FOUND','项目不存在。',false))},
  async list(q:{cursor?:string}):AsyncResult<Page<Project>>{const r=await db.transaction(['projects'],'readonly',tx=>tx.getAll<AggregateRow<ProjectData>>('projects'));if(!r.ok)return r;const all=r.value.map(v=>v.data.project).sort((a,b)=>a.id.localeCompare(b.id)).filter(v=>!q.cursor||v.id>q.cursor);return ok({items:all.slice(0,50),nextCursor:all.length>50?all[49].id:null})},
  async getDirectory():AsyncResult<Directory>{const r=await db.transaction(['project_directory'],'readonly',tx=>tx.get<DirRow>('project_directory','directory'));return r.ok?ok(r.value?.data??{revision:1,entries:[]}):r},
  async getDirectoryReceipt(q:{operationId:string}):AsyncResult<GlobalCommandReceipt|null>{const r=await db.transaction(['project_directory'],'readonly',tx=>tx.get<DirRow>('project_directory','directory'));if(!r.ok)return r;const receipt=r.value?.receipts.find(x=>x.operationId===q.operationId);if(!receipt)return ok(null);try{validateReceipt(receipt,'directory',true);if(receipt.commandScope.kind!=='global')err('CORRUPT_DATA','目录收据必须为全局作用域。')}catch(cause){return {ok:false,error:cause instanceof StorageFailure?cause.detail:contractError('CORRUPT_DATA','目录收据损坏。',false)} }return ok(receipt)},
  commitDirectory(b:{expectedRevision:number;directory:Directory;receipt:GlobalCommandReceipt}):AsyncResult<number>{return boundary(async()=>{
   const global=guard.check(context,{kind:'global'});if(!global.ok)return global
   validateReceipt(b.receipt,'directory',true);if(b.receipt.commandScope.kind!=='global')err('PROJECT_MISMATCH','目录收据必须为全局作用域。')
   if(!Array.isArray(b.directory.entries)||!Number.isInteger(b.expectedRevision)||b.directory.revision!==b.expectedRevision+1)err('VALIDATION_ERROR','目录版本无效。')
   return db.transaction(allStores,'readwrite',async tx=>{
    const prior=await tx.get<DirRow>('project_directory','directory'),old=prior?.data??{revision:1,entries:[]}
    const receipt=prior?.receipts.find(x=>x.operationId===b.receipt.operationId)
    if(receipt){if(receipt.payloadHash!==b.receipt.payloadHash||receipt.idempotencyKey!==b.receipt.idempotencyKey||receipt.service!==b.receipt.service||receipt.operationName!==b.receipt.operationName)err('IDEMPOTENCY_CONFLICT','目录收据冲突。');const version=prior?.receiptRevisions[receipt.operationId];if(!Number.isInteger(version))return err('CORRUPT_DATA','目录收据版本缺失。');return version as number}
    if(old.revision!==b.expectedRevision)err('REVISION_CONFLICT','目录版本冲突。')
    const additions=b.directory.entries.filter(e=>!old.entries.some(o=>o.projectId===e.projectId))
    if(additions.length!==1||b.directory.entries.length!==old.entries.length+1||!old.entries.every(e=>b.directory.entries.some(n=>same(n,e))))err('VALIDATION_ERROR','目录只能增加一个新项目。')
    const entry=additions[0];if(!isString(entry.projectId)||entry.createOperationId!==b.receipt.operationId)err('VALIDATION_ERROR','目录创建记录无效。')
    validateReceipt(b.receipt,entry.projectId,true);if(b.receipt.commandScope.kind!=='global')err('PROJECT_MISMATCH','目录收据必须是全局作用域。')
    const held=guard.check(context,projectScope(entry.projectId));if(!held.ok)throw new StorageFailure(held.error)
    const project=await tx.get<AggregateRow<ProjectData>>('projects',entry.projectId);if(!project||!project.receipts.some(x=>x.operationId===b.receipt.operationId))err('RECOVERY_REQUIRED','项目聚合尚未提交。',b.receipt.operationId)
    await requireJournal(tx,b.receipt,entry.projectId,'project_directory','directory')
    await tx.put('project_directory',{id:'directory',data:b.directory,receipts:[...(prior?.receipts??[]),b.receipt],receiptRevisions:{...(prior?.receiptRevisions??{}),[b.receipt.operationId]:b.directory.revision}} satisfies DirRow)
    return b.directory.revision
   },{context,scope:{kind:'global'},operationId:b.receipt.operationId})
  })},
  commit(b:WriteBatch<Project|ProjectContext|GameSpecification,CommandReceipt>):AsyncResult<number>{return boundary(async()=>{
   if(!isString(b.projectId)||b.aggregateId!==b.projectId||!Array.isArray(b.records)||b.deleteIds?.length)err('VALIDATION_ERROR','项目批次无效。')
   validateReceipt(b.receipt,b.projectId,true)
   const held=guard.check(context,projectScope(b.projectId));if(!held.ok)return held
   if(b.receipt.commandScope.kind==='global'){const global=guard.check(context,{kind:'global'});if(!global.ok)return global}
   return db.transaction(allStores,'readwrite',async tx=>{
    const old=await tx.get<AggregateRow<ProjectData>>('projects',b.aggregateId),again=replay(old,b);if(again!==null)return again
    await requireJournal(tx,b.receipt,b.projectId,'projects',b.aggregateId)
    if(b.receipt.commandScope.kind==='global'&&(old||b.receipt.service!=='ProjectService'||b.receipt.operationName!=='create'))err('VALIDATION_ERROR','全局收据仅用于项目创建。')
    const project=b.records.find((v):v is Project=>'currentContextId'in v)??old?.data.project
    const projectContext=b.records.find((v):v is ProjectContext=>'visualStyle'in v && 'description'in v)??old?.data.context
    const gameSpec=b.records.find((v):v is GameSpecification=>'goal'in v && 'rules'in v)??old?.data.gameSpec??null
    if(!project||!projectContext)return err('VALIDATION_ERROR','缺少项目或上下文。')
    if(project.id!==b.projectId||projectContext.projectId!==b.projectId||project.currentContextId!==projectContext.id||project.currentGameSpecId!==(gameSpec?.id??null)||gameSpec&&gameSpec.projectId!==b.projectId||!isString(project.name)||!isDate(project.createdAt)||!isDate(project.updatedAt)||!Number.isInteger(project.revision)||!isString(projectContext.description)||!Array.isArray(projectContext.constraints))err('VALIDATION_ERROR','项目或上下文无效。')
    if(old&&project.revision!==old.data.project.revision+1)err('REVISION_CONFLICT','项目修订无效。')
    if(!old)await requireAllocated(tx,'project',project.id,{kind:'global'})
    if(!old||old.data.context.id!==projectContext.id)await requireAllocated(tx,'context',projectContext.id,projectScope(b.projectId))
    if(gameSpec&&(!old||old.data.gameSpec?.id!==gameSpec.id))await requireAllocated(tx,'game_specification',gameSpec.id,projectScope(b.projectId))
    const row=createRow(old,b,{project,context:projectContext,gameSpec});await tx.put('projects',row);return row.revision
   },{context,scope:projectScope(b.projectId),operationId:b.receipt.operationId})
  })},
 }
}

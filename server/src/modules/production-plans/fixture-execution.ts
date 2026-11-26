import {createHash,randomUUID} from 'node:crypto'
import type {Pool, PoolClient} from 'pg'
import type {AuthenticatedSession} from '../identity/service.ts'
import {createPostgresRepositories, type DbExecutor} from '../../persistence/postgres.ts'
import {WorkflowExecutionApi,WorkflowExecutionApiError} from '../workflow-runtime/api.ts'
import {createStorageProviderFromEnvironment} from '../storage/provider.ts'
import {productionExecutionLink,type ProductionTaskScope} from './executions.ts'

export type Binding={nodeId:string;portId:string;assetId:string;versionId:string}
const service='ProductionTaskFixture', operation='preflight'
const ttl=5*60_000
const scopeKey=(scope:ProductionTaskScope)=>[scope.projectId,scope.planId,scope.planRevision,scope.taskId]
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const fail=(status:number,code:string,message:string):never=>{throw new WorkflowExecutionApiError(status,code,message)}

export function fixtureBindings(raw:unknown):Binding[]{
  if(!Array.isArray(raw)||raw.length>30)return fail(422,'INVALID_INPUT','输入绑定无效。')
  return raw.map(value=>{
    const fields=['nodeId','portId','assetId','versionId'] as const
    if(!value||Object.keys(value).length!==fields.length||fields.some(key=>typeof value[key]!=='string'||!value[key]||value[key].length>160))
      return fail(422,'INVALID_INPUT','输入绑定无效。')
    return {nodeId:value.nodeId,portId:value.portId,assetId:value.assetId,versionId:value.versionId}
  }).sort((a,b)=>a.nodeId.localeCompare(b.nodeId)||a.portId.localeCompare(b.portId))
}

async function readableInputs(db:DbExecutor,projectId:string,inputs:Binding[],lock=false){
  const materials=new Map<string,{material_id:string;storage_key:string;sha256:string;size_bytes:string}>()
  for(const binding of [...inputs].sort((a,b)=>a.assetId.localeCompare(b.assetId)||a.versionId.localeCompare(b.versionId))){
    const found=await db.query<{material_id:string;storage_key:string;sha256:string;size_bytes:string}>(`SELECT m.material_id,m.storage_key,m.sha256,m.size_bytes FROM asset_versions v
      JOIN assets a ON a.project_id=v.project_id AND a.id=v.asset_id
      JOIN material_metadata m ON m.project_id=v.project_id AND m.material_id=v.material_ref->>'id'
      WHERE v.project_id=$1 AND v.asset_id=$2 AND v.id=$3 AND a.deleted_at IS NULL
        AND m.storage_key IS NOT NULL AND m.payload->>'storageState' IN ('verified','referenced')
      ${lock?'FOR SHARE OF a,v,m':''}`,[projectId,binding.assetId,binding.versionId])
    const material=found.rows[0]??fail(422,'INVALID_ASSET_REFERENCE','素材版本不可用或不属于当前项目。')
    materials.set(material.material_id,material)
  }
  if(materials.size){
    const total=[...materials.values()].reduce((sum,item)=>sum+Number(item.size_bytes),0)
    if(!Number.isSafeInteger(total)||total>50*1024*1024)return fail(422,'INVALID_ASSET_REFERENCE','Fixture 输入素材总量不得超过 50 MiB。')
    const provider=createStorageProviderFromEnvironment()??fail(503,'STORAGE_UNAVAILABLE','素材存储未启用。')
    try{
      for(const material of materials.values()){
        const size=Number(material.size_bytes)
        if(!Number.isSafeInteger(size)||size<1||size>50*1024*1024)throw Error()
        const bytes=await provider.readObject(material.storage_key,size)
        if(bytes.byteLength!==size||createHash('sha256').update(bytes).digest('hex')!==material.sha256)throw Error()
      }
    }catch{return fail(422,'INVALID_ASSET_REFERENCE','素材文件无法读取或校验不一致。')}
    finally{provider.close()}
  }
  return [...materials.keys()]
}
const requestFor=(ref:{definitionId:string;revision:number},inputs:Binding[])=>({
  definitionId:ref.definitionId,definitionRevision:ref.revision,scope:{kind:'all',nodeIds:[]},inputs,modelOverrides:[],
})

export async function readProductionFixtureConfiguration(pool:Pool,runtime:WorkflowExecutionApi,projectId:string,ref:{definitionId:string;revision:number},client?:PoolClient){
  const db=client??pool
  if(!runtime.fixtureEnabled())return fail(503,'CAPABILITY_UNAVAILABLE','隔离 Fixture 未启用。')
  const workflow=await createPostgresRepositories(pool,client?{client}:undefined).workflows.getDefinition(projectId,ref.definitionId,ref.revision)
  if(!workflow)return fail(404,'NOT_FOUND','固定 Workflow 版本不可用。')
  const {rows}=await db.query('SELECT 1 FROM workflow_definitions WHERE project_id=$1 AND id=$2 AND archived_at IS NULL',[projectId,workflow.id])
  if(!rows.length)return fail(404,'NOT_FOUND','固定 Workflow 版本不可用。')
  return {...runtime.fixturePorts(workflow),definitionId:workflow.id,definitionRevision:workflow.revision}
}

export async function productionFixtureOptions(pool:Pool,runtime:WorkflowExecutionApi,scope:ProductionTaskScope,actorId:string,client?:PoolClient){
  const db=client??pool
  if(!runtime.fixtureEnabled())return fail(503,'CAPABILITY_UNAVAILABLE','隔离 Fixture 未启用。')
  const link=await productionExecutionLink(db,scope,actorId)
  await link.check(db)
  const configuration=await readProductionFixtureConfiguration(pool,runtime,scope.projectId,link.workflowRef,client)
  const versions=await fixtureInputVersions(db,scope.projectId,configuration.ports.length>0)
  return {...configuration,versions}
}

export async function fixtureInputVersions(db:DbExecutor,projectId:string,hasPorts:boolean){
  const versions=hasPorts?await db.query(`SELECT a.id "assetId",v.id "versionId",a.payload->>'name' name,v.version_number "versionNumber"
    FROM asset_versions v JOIN assets a ON a.project_id=v.project_id AND a.id=v.asset_id
    JOIN material_metadata m ON m.project_id=v.project_id AND m.material_id=v.material_ref->>'id'
    WHERE v.project_id=$1 AND a.deleted_at IS NULL AND m.storage_key IS NOT NULL
      AND m.payload->>'storageState' IN ('verified','referenced')
    ORDER BY v.created_at DESC,v.id LIMIT 50`,[projectId]):null
  return versions?.rows??[]
}

export async function checkFixtureConfiguration(pool:Pool,runtime:WorkflowExecutionApi,projectId:string,actorId:string,
  ref:{definitionId:string;revision:number},inputs:Binding[],ports:Array<{nodeId:string;portId:string}>){
  if(inputs.some(input=>!ports.some(port=>port.nodeId===input.nodeId&&port.portId===input.portId)))
    return fail(422,'INVALID_INPUT','输入绑定与固定 Workflow 端口不符。')
  await readableInputs(pool,projectId,inputs)
  const checked=await runtime.preflight(projectId,actorId,requestFor(ref,inputs))
  if(checked.dispatch.maximum!==0)return fail(503,'CAPABILITY_UNAVAILABLE','此 Workflow 不符合零费用 Fixture 限制。')
  return checked
}

type Confirmation={id:string;scope:ProductionTaskScope;actorId:string;expiresAt:string;inputs:Binding[];definitionId:string;definitionRevision:number;nodeCount:number;cost:0}
export async function prepareProductionFixture(pool:Pool,runtime:WorkflowExecutionApi,scope:ProductionTaskScope,actorId:string,raw:unknown){
  const inputs=fixtureBindings(raw)
  const options=await productionFixtureOptions(pool,runtime,scope,actorId)
  const checked=await checkFixtureConfiguration(pool,runtime,scope.projectId,actorId,
    {definitionId:options.definitionId,revision:options.definitionRevision},inputs,options.ports)
  return {id:randomUUID(),scope,actorId,expiresAt:new Date(Date.now()+ttl).toISOString(),inputs,
    definitionId:checked.definitionId,definitionRevision:checked.definitionRevision,nodeCount:checked.selectedNodeIds.length,cost:0 as const}
}

export async function saveFixtureConfirmation(db:PoolClient,pool:Pool,confirmation:Confirmation,key:string){
  const {scope,actorId,inputs}=confirmation
  const receiptKey=hash([actorId,key]),payloadHash=hash([scopeKey(scope),inputs])
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[scope.projectId+service+receiptKey])
  const {journal}=createPostgresRepositories(pool,{client:db})
  const existing=await journal.findReceipt(scope.projectId,service,operation,receiptKey)
  if(existing){
    if(existing.payload_hash!==payloadHash)return fail(409,'IDEMPOTENCY_CONFLICT','预检键已用于不同执行配置。')
    return existing.result_snapshot as Confirmation
  }
  await journal.recordReceipt(scope.projectId,{id:confirmation.id,service,operationName:operation,idempotencyKey:receiptKey,
    payloadHash,resultSnapshot:confirmation,actorId,committedAt:new Date().toISOString()})
  return confirmation
}

export async function fixtureStartConfirmation(db:PoolClient,repo:ReturnType<typeof createPostgresRepositories>,scope:ProductionTaskScope,actorId:string,id:unknown,key:string){
  if(typeof id!=='string'||!/^[\da-f-]{36}$/.test(id))return fail(422,'INVALID_CONFIRMATION','请先完成执行预检。')
  const receiptKey=hash([actorId,key]),payloadHash=hash([scopeKey(scope),id])
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[hash([scope.projectId,service,'start',receiptKey])])
  const previous=await repo.journal.findReceipt(scope.projectId,service,'start',receiptKey)
  if(previous&&previous.payload_hash!==payloadHash)return fail(409,'IDEMPOTENCY_CONFLICT','该运行请求键已用于另一项确认。')
  const {rows:[receipt]}=await db.query<{result_snapshot:Confirmation}>(
    'SELECT result_snapshot FROM command_receipts WHERE project_id=$1 AND id=$2 AND service=$3 AND operation_name=$4',
    [scope.projectId,id,service,operation])
  const confirmed=receipt?.result_snapshot
  if(!confirmed||confirmed.actorId!==actorId||hash(scopeKey(confirmed.scope))!==hash(scopeKey(scope)))return fail(404,'NOT_FOUND','找不到当前任务的执行确认。')
  if(!previous)await repo.journal.recordReceipt(scope.projectId,{id:randomUUID(),service,operationName:'start',
    idempotencyKey:receiptKey,payloadHash,resultSnapshot:{confirmationId:id},actorId,committedAt:new Date().toISOString()})
  return confirmed
}

export async function startProductionFixture(pool:Pool,runtime:WorkflowExecutionApi,scope:ProductionTaskScope,session:Pick<AuthenticatedSession,'id'|'userId'|'tokenHash'>,confirmed:Pick<Confirmation,'id'|'definitionId'|'definitionRevision'|'inputs'|'expiresAt'>,requestId:string,
  batch?:{check:(client:PoolClient)=>Promise<void>;associate:(client:PoolClient,executionId:string)=>Promise<void>},productionEnabled=false){
  if(!runtime.fixtureEnabled()&&!productionEnabled)return fail(503,'CAPABILITY_UNAVAILABLE','隔离 Fixture 未启用。')
  const link=await productionExecutionLink(pool,scope,session.userId)
  if(confirmed.definitionId!==link.workflowRef.definitionId||confirmed.definitionRevision!==link.workflowRef.revision)
    return fail(409,'INVALID_CONFIRMATION','固定 Workflow 已变化。')
  let materialIds:string[]=[]
  const onCreated=async(client:PoolClient,execution:import('../../../../src/infrastructure/repository/domain.ts').WorkflowExecution,executionActorId:string)=>{
    await link.onCreated(client,execution,executionActorId)
    await batch?.associate(client,execution.id)
    const {materials}=createPostgresRepositories(pool,{client})
    for(const materialId of materialIds)await materials.saveReference(scope.projectId,{id:randomUUID(),materialId,ownerType:'workflow_execution',ownerId:execution.id,executionId:execution.id})
  }
  const beforeCreate=async(client:PoolClient)=>{
    if(!(Date.parse(confirmed.expiresAt)>Date.now()))return fail(409,'CONFIRMATION_EXPIRED','执行确认已过期，请重新预检。')
    await link.check(client,true)
    await batch?.check(client)
    materialIds=await readableInputs(client,scope.projectId,confirmed.inputs,true)
  }
  const created=await runtime.create(scope.projectId,session.userId,session,hash([service,confirmed.id]),
    requestFor(link.workflowRef,confirmed.inputs),requestId,undefined,runtime.fixtureEnabled()?{
      fingerprint:link.fingerprint,
      beforeCreate,onCreated,
    }:undefined,runtime.fixtureEnabled()?undefined:{fingerprint:link.fingerprint,beforeCreate,onCreated})
  return {status:created.status,data:{executionId:created.result.execution.id,taskRunId:created.result.execution.taskRunId}}
}

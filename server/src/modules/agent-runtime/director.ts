import {normalizeDirectSkill, type DirectSkill} from '../asset-skills/contract.ts'
import {activeProjectRuns} from '../production-plans/executions.ts'
import {freezeTask,recordAgentAttempt} from '../production-plans/agent-task.ts'
import { recoveryForRun } from './recovery-policy.ts'
import { isWorkflowImageSize, supportsImageSizeSelection, type WorkflowImageSize } from '../../../../src/infrastructure/repository/workflow-image-sizes.ts'
import { canvasInputSeparator, collectCanvasInputs, canvasImageMaterialId, eligibleCanvasContext } from './canvas-inputs.ts'
import { canvasNodeLifetime, readCanvasReferenceSelection, isCanvasGenerationNode, parseCanvasRatio, readCanvasOutputDraft, reserveCanvasGeneration } from '../../../../src/infrastructure/repository/canvas-generation.ts'
import { createRouteResolver, imageSizeSelectionModels } from '../admin/route-resolver.ts'
import { createHash, randomUUID } from 'node:crypto'
import type { Pool } from 'pg'
import { createPostgresRepositories, withTransaction } from '../../persistence/postgres.ts'
import { AuthorizationService } from '../authorization/service.ts'
import { SecurityAuditService } from '../authorization/security-audit.ts'
import type { AuthenticatedSession, IdentityService } from '../identity/service.ts'
import { ServerModeService } from '../server-mode/service.ts'
import { AgentJobQueue } from './job-queue.ts'
import { AgentRuntimeError } from './orchestrator.ts'
import { ConversationRepository } from './conversation-repository.ts'

export class DirectorService {
  private readonly pool:Pool
  private readonly identity:IdentityService
  constructor(pool:Pool,identity:IdentityService) { this.pool=pool;this.identity=identity }

  async submit(input:{projectId:string;conversationId?:string;rerunId?:string;continueFrom?:string;canvasId?:unknown;prompt?:unknown;directSkill?:unknown;productionTask?:unknown;productionBatch?:{batchId:string;taskId:string};productionSource?:unknown;imageCount?:unknown;generationType?:unknown;modelId?:unknown;referenceObjectId?:unknown;referenceMaterialId?:unknown;contextObjectId?:unknown;quotedReplyId?:unknown;aspectRatio?:unknown;imageSize?:unknown;output?:unknown;actorId:string;session:Pick<AuthenticatedSession,'id'|'userId'|'tokenHash'>;key:string;requestId:string}) {
    const {projectId,actorId}=input
    const prompt=typeof input.prompt==='string'?input.prompt.trim():''
    const direct=input.directSkill!==undefined
    if(direct && (input.prompt!==undefined && (typeof input.prompt!=='string'||prompt) ||
      [input.productionTask,input.productionSource,input.output,input.generationType,input.continueFrom,input.rerunId,
        input.quotedReplyId,input.referenceObjectId,input.referenceMaterialId,input.contextObjectId,input.modelId,input.aspectRatio,input.imageSize,input.productionBatch].some(value=>value!==undefined) ||
      input.imageCount!==undefined && input.imageCount!==1))
      throw new AgentRuntimeError(422,'VALIDATION','资产工具需单独提交。')
    if(!direct&&!prompt||prompt.length>12000||input.canvasId!==undefined&&(typeof input.canvasId!=='string'||!input.canvasId||input.canvasId.length>160))
      throw new AgentRuntimeError(422,'VALIDATION','A valid prompt and Canvas are required.')
    let productionSource=input.productionSource
    if(productionSource!==undefined&&(typeof productionSource!=='string'||!productionSource.trim()||productionSource.length>48000||input.output||input.generationType||input.referenceObjectId||input.referenceMaterialId))
      throw new AgentRuntimeError(422,'VALIDATION','策划附件需要 1 至 48,000 字的纯文本。')
    const imageCount=input.imageCount??1
    if(typeof imageCount!=='number'||!Number.isInteger(imageCount)||imageCount<1||imageCount>4)
      throw new AgentRuntimeError(422,'VALIDATION','图片数量必须为 1 至 4。')
    const generationType=input.generationType
    if(generationType!==undefined&&generationType!=='image'&&generationType!=='text')
      throw new AgentRuntimeError(422,'VALIDATION','生成类型必须为图片或文本。')
    const modelId=input.modelId
    if(modelId!==undefined){
      const resolved=await createRouteResolver(this.pool)(generationType==='image'?'image':'llm')
      if(!resolved||resolved.modelId!==modelId)
        throw new AgentRuntimeError(422,'VALIDATION','所选模型当前不可用，请重新选择。')
    }
    const optionalId=(value:unknown)=>{
      if(value===undefined)return undefined
      if(typeof value!=='string'||!value||value.length>160)throw new AgentRuntimeError(422,'VALIDATION','引用信息无效。')
      return value
    }
    let contextObjectId=optionalId(input.contextObjectId),quotedReplyId=optionalId(input.quotedReplyId)
    const referenceObjectId=optionalId(input.referenceObjectId)
    const requestedMaterial=optionalId(input.referenceMaterialId)
    if((referenceObjectId||requestedMaterial)&&generationType==='text')
      throw new AgentRuntimeError(422,'VALIDATION','请选择当前画布上的图片。')
    const imageSize=input.imageSize
    if(imageSize!==undefined){
      const resolved=await createRouteResolver(this.pool)('image')
      if(generationType!=='image'||!isWorkflowImageSize(imageSize)||!resolved||
        !supportsImageSizeSelection(modelId??resolved.modelId, imageSizeSelectionModels()))
        throw new AgentRuntimeError(422,'VALIDATION','所选分辨率当前不可用，请重新选择。')
    }
    const aspectRatio=input.aspectRatio
    const ratio=aspectRatio===undefined?1:parseCanvasRatio(aspectRatio)
    if(ratio===null)throw new AgentRuntimeError(422,'VALIDATION','图片比例需在 1:4 至 4:1 之间。')
    const output=input.output as {sourceId?:unknown;targetId?:unknown;retryRunId?:unknown;replaceRunId?:unknown;expectedCanvasRevision?:unknown;x?:unknown;y?:unknown}|undefined
    if(output!==undefined&&(!output||typeof output!=='object'||typeof output.sourceId!=='string'||!output.sourceId||
      output.sourceId.length>160||output.targetId!==undefined&&(typeof output.targetId!=='string'||!output.targetId||output.targetId.length>160)||typeof output.x!=='number'||!Number.isFinite(output.x)||
      output.retryRunId!==undefined&&(!output.targetId||typeof output.retryRunId!=='string'||!output.retryRunId||output.retryRunId.length>160)||output.replaceRunId!==undefined&&(!output.targetId||typeof output.replaceRunId!=='string'||!output.replaceRunId||output.replaceRunId.length>160||!Number.isSafeInteger(output.expectedCanvasRevision))||output.expectedCanvasRevision!==undefined&&(!output.targetId||!Number.isSafeInteger(output.expectedCanvasRevision))||typeof output.y!=='number'||!Number.isFinite(output.y)||!generationType||imageCount!==1))
      throw new AgentRuntimeError(422,'VALIDATION','生成输出需要来源图层、有效位置和生成类型。')
    const serviceKey=`GameDirector:${actorId}`,operation='conversation.submit'
    return withTransaction(this.pool,async({client})=>{
      await this.identity.lockActiveSession(client,input.session)
      const permissions=new AuthorizationService()
      await permissions.authorizeProject(client,actorId,projectId,'agent.execute')
      // Serialize same-key submissions and Canvas provisioning across sessions.
      const project=await client.query('SELECT id FROM projects WHERE id=$1 FOR NO KEY UPDATE',[projectId])
      if(!project.rowCount)throw new AgentRuntimeError(404,'NOT_FOUND','Project not found.')
      await permissions.authorizeProject(client,actorId,projectId,'agent.execute',true)
      const repos=createPostgresRepositories(this.pool,{client}),service=new ServerModeService(repos)
      const previous=await repos.journal.findReceipt(projectId,serviceKey,operation,input.key)
      const conversations=new ConversationRepository(client)
      let conversation=!previous&&input.conversationId?await conversations.get(projectId,input.conversationId,true):undefined
      if(!previous&&input.conversationId&&!conversation)throw new AgentRuntimeError(404,'NOT_FOUND','Conversation not found in this project.')
      const canvasId:string=previous?.result_snapshot.canvasId??conversation?.canvasId??(typeof input.canvasId==='string'
        ?(await service.canvas(projectId,input.canvasId)).document.id
        :(await service.listCanvases(projectId))[0]?.id??(await service.createCanvas(projectId)).id)
      const original=input.rerunId?(await client.query<{message_id:string;content:string;versions:string[];direct_skill:DirectSkill|null;material_id:string|null;production_source:string|null;context_id:string|null;quote_id:string|null}>(`
          SELECT r.message_id,m.content,d.payload->'director'->'directSkill' AS direct_skill,d.payload->'director'->>'referenceMaterialId' AS material_id,d.payload->'director'->>'productionSource' AS production_source, d.payload->'director'->>'contextObjectId' AS context_id, d.payload->'director'->>'quotedReplyId' AS quote_id,
            ARRAY(SELECT entry->'version'->>'id' FROM jsonb_array_elements(COALESCE(t.payload->'contextSnapshot'->'assets','[]')) entry) AS versions
          FROM agent_conversation_runs r JOIN agent_messages m ON m.id=r.message_id
          JOIN task_runs t ON t.project_id=r.project_id AND t.id=r.task_run_id
          JOIN agent_run_details d ON d.project_id=r.project_id AND d.task_run_id=r.task_run_id
          WHERE r.project_id=$1 AND r.conversation_id=$2 AND r.task_run_id=$3`,
          [projectId,input.conversationId,input.rerunId])).rows[0]:undefined
      let directSkill:DirectSkill|undefined=original?.direct_skill??undefined
      if(direct){
        directSkill=normalizeDirectSkill(input.directSkill,canvasId)
        if(!directSkill)throw new AgentRuntimeError(422,'VALIDATION','资产工具参数或来源无效。')
      }
      const digest=createHash('sha256').update(JSON.stringify([input.conversationId??null,input.canvasId??null,prompt,...(directSkill?[{directSkill}]:[]),...(input.productionTask?[{productionTask:input.productionTask}]:[]),...(input.productionBatch?[{productionBatch:input.productionBatch}]:[]),...(productionSource?[{productionSource}]:[]),...(imageCount===1?[]:[imageCount]),...(generationType?[generationType]:[]),...(modelId?[modelId]:[]),...(referenceObjectId?[referenceObjectId]:[]),...(requestedMaterial?[{referenceMaterialId:requestedMaterial}]:[]),...(aspectRatio?[aspectRatio]:[]),...(imageSize?[{imageSize}]:[]),...(contextObjectId?[{contextObjectId}]:[]),...(quotedReplyId?[{quotedReplyId}]:[]),...(input.continueFrom?[{continueFrom:input.continueFrom}]:[]),...(input.rerunId?[{rerunId:input.rerunId}]:[]),...(output?[[output.sourceId,output.x,output.y,...(output.targetId?[output.targetId]:[]),...(output.retryRunId?[output.retryRunId]:[]),...(output.replaceRunId?[output.replaceRunId]:[]),...(output.expectedCanvasRevision!==undefined?[output.expectedCanvasRevision]:[])]]:[])])).digest('hex')
      if(previous){
        if(previous.payload_hash!==digest)throw new AgentRuntimeError(409,'IDEMPOTENCY_CONFLICT','The submission key belongs to a different message.')
        return previous.result_snapshot
      }
      if(conversation){
        if(input.canvasId!==undefined&&input.canvasId!==conversation.canvasId)throw new AgentRuntimeError(409,'CANVAS_MISMATCH','This conversation belongs to another Canvas.')
        if(await conversations.hasActiveRun(projectId,conversation.id))throw new AgentRuntimeError(409,'TURN_ACTIVE','Wait for the current turn or cancel it before sending another message.')
      }else{
        const title=directSkill?.label??Array.from(prompt.replace(/\s+/g,' ')).slice(0,24).join('')
        conversation=await conversations.create(projectId,actorId,canvasId,title)
      }
      if(input.rerunId||input.continueFrom){
        const source=await client.query("SELECT 1 FROM agent_run_details WHERE project_id=$1 AND task_run_id=$2 AND payload->'director' ? 'productionTask'",[projectId,input.rerunId??input.continueFrom])
        if(source.rowCount)throw new AgentRuntimeError(409,'TASK_RETRY','请从制作任务详情重新核对并执行。')
      }
      const productionTask=!input.continueFrom&&!input.rerunId?await freezeTask(client,projectId,conversation.canvasId,actorId,prompt,input.productionTask):undefined
      if(input.productionBatch){
        if(process.env.FORGE_PRODUCTION_BATCH_ENABLED!=='true'||!productionTask||productionTask.taskId!==input.productionBatch.taskId)
          throw new AgentRuntimeError(503,'CAPABILITY_UNAVAILABLE','正式 Production Batch 能力尚未启用。')
        const capacityLock=createHash('sha256').update(JSON.stringify(['production-batch-capacity',projectId])).digest('hex')
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[capacityLock])
        const {rows:[batch]}=await client.query<{id:string;plan_id:string;plan_revision:number;actor_id:string;session_id:string|null;command_state:string;concurrency:number;expires_at:Date;head_revision:number}>(`
          SELECT b.id,b.plan_id,b.plan_revision,b.actor_id,b.session_id,b.command_state,b.concurrency,b.expires_at,p.head_revision
          FROM production_batches b JOIN production_plans p ON p.project_id=b.project_id AND p.id=b.plan_id
          WHERE b.project_id=$1 AND b.id=$2 FOR UPDATE OF b`,[projectId,input.productionBatch.batchId])
        if(!batch||batch.command_state!=='active'||batch.expires_at.getTime()<=Date.now()||batch.head_revision!==productionTask.revision||
          batch.plan_id!==productionTask.planId||batch.plan_revision!==productionTask.revision||batch.actor_id!==actorId||batch.session_id!==input.session.id)
          throw new AgentRuntimeError(409,'BATCH_NOT_RUNNABLE','批次授权或任务版本已变化。')
        const {rows:[item]}=await client.query<{task_id:string;task_run_id:string|null;execution_id:string|null}>(`SELECT task_id,task_run_id,execution_id FROM production_batch_items
          WHERE project_id=$1 AND batch_id=$2 AND task_id=$3 FOR UPDATE`,[projectId,batch.id,input.productionBatch.taskId])
        if(!item||item.task_run_id||item.execution_id)throw new AgentRuntimeError(409,'BATCH_ITEM_ALREADY_DISPATCHED','批次任务已派发。')
        const {rows:[activeBatch]}=await client.query<{count:number}>(`SELECT count(*)::int count FROM production_batch_items i
          JOIN production_task_executions l ON l.project_id=i.project_id AND l.task_run_id=i.task_run_id
          LEFT JOIN server_agent_jobs aj ON l.run_kind='agent' AND aj.project_id=l.project_id AND aj.task_run_id=l.task_run_id
          LEFT JOIN server_workflow_jobs wj ON l.run_kind='workflow' AND wj.project_id=l.project_id AND wj.execution_id=l.execution_id
          WHERE i.project_id=$1 AND i.batch_id=$2 AND ((l.run_kind='agent' AND aj.state IN ('queued','running','paused','outcome_unknown'))
            OR (l.run_kind='workflow' AND wj.state IN ('queued','running','paused','waiting_approval','outcome_unknown')))` ,[projectId,batch.id])
        if(Number(activeBatch!.count)>=batch.concurrency||await activeProjectRuns(client,projectId)>=2)
          throw new AgentRuntimeError(429,'BATCH_CAPACITY','批次或项目并发容量已满，请稍后重试。')
      }
      if(productionTask&&(generationType||output||productionSource||referenceObjectId||requestedMaterial))throw new AgentRuntimeError(422,'TASK_OPTIONS','制作任务应单独提交。')
      let referenceMaterialId=requestedMaterial
      if(productionTask){
        const materials=[...new Set([...productionTask.pins.map(p=>p.materialId),...productionTask.upstream.map(p=>p.output.materialId)].filter(Boolean))]
        if(materials.length){
          await permissions.authorizeProject(client,actorId,projectId,'asset.read',true)
          const images=await client.query<{material_id:string}>(`SELECT material_id FROM material_metadata
            WHERE project_id=$1 AND material_id=ANY($2::text[]) AND storage_key IS NOT NULL
              AND payload->>'mediaType' IN ('image/png','image/jpeg','image/webp') AND payload->>'storageState' IN ('verified','referenced')`,[projectId,materials])
          if(images.rows.length===1)referenceMaterialId=images.rows[0]!.material_id
        }
      }
      let selectedModelId=modelId
      let selectedImageSize=imageSize
      let request=directSkill?`执行「${directSkill.label}」`:prompt
      let fixedInputs:{canvasRevision:number;sources:{id:string;revision:number}[]}|undefined
      if(referenceObjectId){
        const canvas=await service.canvas(projectId,conversation.canvasId)
        const object=canvas.objects.find(item=>item.id===referenceObjectId)
        const materialId=canvasImageMaterialId(object)
        if(!materialId)
          throw new AgentRuntimeError(422,'VALIDATION','请选择 PNG、JPEG 或 WebP 图片。')
        if(requestedMaterial&&requestedMaterial!==materialId)throw new AgentRuntimeError(422,'VALIDATION','参考图片不匹配。')
        referenceMaterialId=materialId
        contextObjectId??=referenceObjectId
      }
      if(!productionTask&&(referenceMaterialId||quotedReplyId&&generationType!=='text')){
        const images=!referenceMaterialId&&quotedReplyId?(await conversations.quotedDeliveries(projectId,conversation.id,quotedReplyId)).filter(item=>item.kind!=='text'&&item.materialId):[]
        const ids=referenceMaterialId?[referenceMaterialId]:images.map(image=>image.materialId)
        if(ids.length){
          await permissions.authorizeProject(client,actorId,projectId,'asset.read',true)
          const verified=await client.query<{material_id:string}>(`SELECT material_id FROM material_metadata
            WHERE project_id=$1 AND material_id=ANY($2::text[]) AND storage_key IS NOT NULL
              AND payload->>'mediaType' IN ('image/png','image/jpeg','image/webp')
              AND payload->>'storageState' IN ('verified','referenced') FOR UPDATE`,[projectId,ids])
          if(referenceMaterialId&&!verified.rowCount)throw new AgentRuntimeError(422,'VALIDATION','参考图片已不可用。')
          const image=images.find(d=>verified.rows.some(m=>m.material_id===d.materialId))
          if(image){
            referenceMaterialId=image.materialId!
            if(!contextObjectId&&image.kind==='image'&&image.canvasObjectId){
              const current=await client.query("SELECT 1 FROM canvas_objects WHERE project_id=$1 AND document_id=$2 AND id=$3 AND payload#>>'{content,material,id}'=$4",[projectId,conversation.canvasId,image.canvasObjectId,image.materialId])
              if(current.rowCount)contextObjectId=image.canvasObjectId
            }
          }
        }
      }
      const reservationType=generationType??(imageCount>1?'image':undefined)
      const generation=reservationType?await (async()=>{
        const canvas=await service.canvas(projectId,conversation.canvasId)
        const pending=await conversations.pendingCanvasGenerations(projectId,conversation.canvasId)
        const generation=reserveCanvasGeneration(reservationType,reservationType==='image'?imageCount:1,[
          ...canvas.objects.map(object=>({...object.position,...object.size})),
          ...pending.flatMap(({generation})=>generation.emptySlot?[...generation.slots,generation.emptySlot]:generation.slots),
        ],ratio)
        if(!output)return generation
        if(!output.targetId&&!canvas.objects.some(object=>object.id===output.sourceId))
          throw new AgentRuntimeError(422,'VALIDATION','来源图层已不存在。')
        if(typeof output.targetId==='string'){
          await permissions.authorizeProject(client,actorId,projectId,'canvas.write',true)
          await client.query('SELECT id FROM canvas_documents WHERE project_id=$1 AND id=$2 FOR SHARE',[projectId,conversation.canvasId])
          const fixed=await service.canvas(projectId,conversation.canvasId)
          const target=fixed.objects.find(object=>object.id===output.targetId)
          const latest=(await conversations.canvasNodeRuns(projectId,conversation.canvasId)).find(run=>run.targetId===output.targetId)
          const replacing=typeof output.replaceRunId==='string'&&latest?.applied?.runId===output.replaceRunId
          if(output.expectedCanvasRevision!==undefined&&fixed.document.revision!==output.expectedCanvasRevision)
            throw new AgentRuntimeError(409,'CANVAS_REVISION_CONFLICT','画布已更新，请重新核对来源。')
          const draft=replacing?latest?.applied:readCanvasOutputDraft(target?.content)
          if(!target||!draft||draft.type!==reservationType||(output.replaceRunId&&!replacing)||latest?.state==='outcome_unknown'||pending.some(run=>run.generation.targetObjectId===target.id))
            throw new AgentRuntimeError(409,'OUTPUT_UNAVAILABLE','生成节点已在运行或已生成。')
          const referenceSourceId=reservationType==='image'?readCanvasReferenceSelection(target.content):undefined
          const inputs=collectCanvasInputs(fixed.objects,target.id,reservationType)
          if(inputs.missingReference)throw new AgentRuntimeError(422,'REFERENCE_MISSING','所选参考图已不可用，请重新选择。')
          if(typeof output.retryRunId==='string'){
            if(latest?.runId!==output.retryRunId||!['failed','cancelled'].includes(latest.state)||
              (latest.referenceSourceId??undefined)!==referenceSourceId)
              throw new AgentRuntimeError(409,'RETRY_UNAVAILABLE','该任务无法安全重试。')
            const previous=await client.query<{prompt:string;referenceMaterialId?:string;modelId?:string;imageSize?:WorkflowImageSize;fixedInputs?:typeof fixedInputs}>(`
              SELECT m.content AS prompt,d.payload->'director'->>'referenceMaterialId' AS "referenceMaterialId",
                d.payload->'director'->>'modelId' AS "modelId",d.payload->'director'->>'imageSize' AS "imageSize",d.payload->'director'->'fixedInputs' AS "fixedInputs"
              FROM server_agent_jobs j JOIN agent_run_details d ON d.project_id=j.project_id AND d.task_run_id=j.task_run_id
              JOIN agent_conversation_runs l ON l.project_id=j.project_id AND l.task_run_id=j.task_run_id
              JOIN agent_messages m ON m.id=l.message_id AND m.project_id=j.project_id
              WHERE j.project_id=$1 AND j.task_run_id=$2 AND j.state IN ('failed','cancelled','completed')
                AND d.payload->'director'->>'canvasId'=$3
                AND d.payload->'director'->'generation'->>'targetObjectId'=$4
                AND d.payload->'director'->'generation'->>'type'=$5`,[projectId,output.retryRunId,conversation.canvasId,target.id,reservationType])
            const snapshot=previous.rows[0]
            if(!snapshot)throw new AgentRuntimeError(409,'RETRY_UNAVAILABLE','该任务无法安全重试。')
            request=snapshot.prompt
            referenceMaterialId=snapshot.referenceMaterialId??undefined
            selectedModelId=snapshot.modelId??undefined
            selectedImageSize=snapshot.imageSize??undefined
            fixedInputs=snapshot.fixedInputs??undefined
          }else{
            const sources=fixed.objects.filter(object=>object.id!==target.id&&object.references.some(ref=>ref.objectId===target.id))
            if(sources.some(source=>readCanvasOutputDraft(source.content)))
              throw new AgentRuntimeError(422,'SOURCE_PENDING','等待来源结果。')
            const generationSources=new Set((await conversations.canvasNodeRuns(projectId,conversation.canvasId))
              .flatMap(run=>run.applied?[run.targetId]:[]))
            const hasGenerationInput=inputs.sources.some(source=>isCanvasGenerationNode(source.content)||generationSources.has(source.id))
            fixedInputs={canvasRevision:fixed.document.revision,sources:inputs.sources.map(({id,revision})=>({id,revision}))}
            referenceMaterialId=inputs.referenceMaterialId
            if((!hasGenerationInput&&fixedInputs.sources.length<2)||!fixedInputs.sources.some(source=>source.id===output.sourceId))
              throw new AgentRuntimeError(422,'VALIDATION','请先连接两个可用来源。')
            request=`${draft.prompt.trim()||'根据已连接的来源生成结果。'}${canvasInputSeparator}${inputs.context}`
          }
          return {...generation,sourceObjectId:output.sourceId as string,targetObjectId:target.id,targetLifetime:canvasNodeLifetime(target.content),referenceSourceId,nodePrompt:draft.prompt,
            ...(replacing?{replaceRunId:output.replaceRunId as string}:{}),
            slots:[{...target.position,...target.size}]}
        }
        return {...generation,sourceObjectId:output.sourceId as string,
          slots:[{...generation.slots[0]!,x:Number(output.x),y:Number(output.y)}]}
      })():undefined
      let messageId:string
      let assetVersionIds:string[]|undefined=productionTask?[...new Set(productionTask.pins.map(p=>p.versionId))]:undefined
      let checkpoint:string|undefined
      if(input.continueFrom){
        // The conversation row is locked above. A terminal attempt can have only one successor.
        const {rows:[source]}=await client.query<{message_id:string;content:string}>(`
          SELECT l.message_id,p.content FROM agent_conversation_runs l
          JOIN agent_director_reply_previews p USING(task_run_id)
          JOIN server_agent_jobs j USING(project_id,task_run_id)
          WHERE l.project_id=$1 AND l.conversation_id=$2 AND l.task_run_id=$3
            AND j.state IN ('failed','outcome_unknown','cancelled') AND length(p.content)>0
            AND NOT EXISTS(SELECT 1 FROM agent_conversation_replies a WHERE a.task_run_id=l.task_run_id)
            AND NOT EXISTS(SELECT 1 FROM agent_conversation_runs child JOIN agent_run_details d USING(project_id,task_run_id)
              WHERE child.conversation_id=l.conversation_id AND d.payload->'director'->>'continueFrom'=l.task_run_id)`,
          [projectId,conversation.id,input.continueFrom])
        if(!source||source.content.length>=48000)throw new AgentRuntimeError(409,'RECOVERY_NOT_ALLOWED','此版本的正文无法继续生成，请刷新会话。')
        messageId=source.message_id
        checkpoint=source.content
      }else if(input.rerunId){
        if(!original||original.content!==request||generation||!(await recoveryForRun(client,projectId,input.rerunId)).actions.includes('rerun'))
          throw new AgentRuntimeError(409,'RECOVERY_NOT_ALLOWED','当前任务无法直接重新执行。')
        if(original.material_id||original.versions.length)await permissions.authorizeProject(client,actorId,projectId,'asset.read',true)
        if(original.material_id){
          const material=await client.query(`SELECT 1 FROM material_metadata WHERE project_id=$1 AND material_id=$2
            AND storage_key IS NOT NULL AND payload->>'storageState' IN ('verified','referenced') FOR UPDATE`,[projectId,original.material_id])
          if(!material.rowCount)throw new AgentRuntimeError(422,'RECOVERY_REFERENCE_UNAVAILABLE','原参考素材已不可用。请修改指令并重新选择素材。')
          referenceMaterialId=original.material_id
        }
        productionSource=original.production_source??undefined;contextObjectId=original.context_id??undefined;quotedReplyId=original.quote_id??undefined
        assetVersionIds=original.versions
        messageId=original.message_id
      }else messageId=await conversations.append(projectId,conversation.id,'user','prompt',request)
      if(contextObjectId){
        const selected=await client.query(`SELECT 1 FROM canvas_objects o WHERE o.project_id=$1 AND o.document_id=$2 AND o.id=$3 AND ${eligibleCanvasContext}`,[projectId,conversation.canvasId,contextObjectId])
        if(!selected.rowCount)throw new AgentRuntimeError(422,'VALIDATION','当前画布对象已不可用，请重新选择。')
      }
      if(quotedReplyId){
        const quoted=await client.query("SELECT 1 FROM agent_messages WHERE project_id=$1 AND conversation_id=$2 AND id=$3 AND role='assistant'",[projectId,conversation.id,quotedReplyId])
        if(!quoted.rowCount)throw new AgentRuntimeError(422,'VALIDATION','引用回复已不可用。')
      }
      if(quotedReplyId&&prompt==='将引用的完整策划转换为制作画布。'){
        const existing=await client.query("SELECT 1 FROM production_plans WHERE project_id=$1 AND draft->'board'->>'canvasId'=$2 AND draft->'board'->>'sourceMessageId'=$3",[projectId,conversation.canvasId,quotedReplyId])
        if(existing.rowCount)throw new AgentRuntimeError(409,'ALREADY_CONVERTED','已有对应的制作画布。')
      }
      const {task,plan}=await service.createAgentTask(projectId,{intent:request,assetVersionIds})
      const at=new Date().toISOString(),runId=randomUUID()
      const authorization={kind:'director_message',actorId,messageId,at}
      const snapshot={...plan,status:'confirmed',confirmation:null,executionAuthorization:authorization}
      const run={id:runId,taskId:task.id,projectId,runNumber:1,status:'pending',planSnapshot:snapshot,
        contextSnapshot:task.creationContextSnapshot,steps:[],logs:[],workflowExecutionIds:[],budgetSnapshot:{},artifactRefs:[],
        createdAt:at,startedAt:null,completedAt:null,error:null}
      await repos.agentPlans.save(projectId,snapshot)
      await repos.tasks.save(projectId,{...task,runIds:[runId],latestRunId:runId})
      await repos.tasks.saveRun(projectId,run)
      await repos.agentRunDetails.save(projectId,task.id,runId,{
        schemaVersion:1,projectId,taskId:task.id,taskRunId:runId,createdAt:at,runtimeMode:'tokenbox',
        director:{...(directSkill?{directSkill}:{}),...(input.productionBatch?{productionBatch:input.productionBatch}:{}),...(productionTask?{productionTask}:{}),...(input.continueFrom?{continueFrom:input.continueFrom}:{}),...(productionSource?{productionSource}:{}),conversationId:conversation.id,canvasId:conversation.canvasId,imageCount,generationType,modelId:selectedModelId,...(contextObjectId?{contextObjectId}:{}),...(quotedReplyId?{quotedReplyId}:{}),...(selectedImageSize?{imageSize:selectedImageSize}:{}),...(aspectRatio?{aspectRatio}:{}),...(referenceMaterialId?{referenceMaterialId}:{}),...(referenceObjectId?{referenceObjectId}:{}),...(generation?{generation}:{}),...(fixedInputs?{fixedInputs}:{})},
      })
      if(productionTask)await recordAgentAttempt(client,{projectId,planId:productionTask.planId,planRevision:productionTask.revision,
        taskId:productionTask.taskId,taskRunId:runId,actorId,createdAt:at})
      if(input.productionBatch){
        const linked=await client.query(`UPDATE production_batch_items SET task_run_id=$4 WHERE project_id=$1 AND batch_id=$2
          AND task_id=$3 AND task_run_id IS NULL AND execution_id IS NULL AND rejection_code IS NULL`,
        [projectId,input.productionBatch.batchId,input.productionBatch.taskId,runId])
        if(linked.rowCount!==1)throw new AgentRuntimeError(409,'BATCH_ITEM_ALREADY_DISPATCHED','批次任务已派发。')
      }
      if(referenceMaterialId){
        const available=await client.query(`SELECT 1 FROM material_metadata WHERE project_id=$1 AND material_id=$2
          AND storage_key IS NOT NULL AND payload->>'storageState' IN ('verified','referenced') FOR UPDATE`,[projectId,referenceMaterialId])
        if(!available.rowCount)throw new AgentRuntimeError(422,'VALIDATION','参考图片已不可用，请检查来源。')
        await client.query(`INSERT INTO material_references(id,project_id,material_id,owner_type,owner_id,payload)
          VALUES($1,$2,$3,'agent_run',$4,$5)`,[randomUUID(),projectId,referenceMaterialId,runId,{role:'generation_input',targetObjectId:generation?.targetObjectId}])
      }
      await conversations.linkRun(projectId,conversation.id,messageId,runId)
      if(checkpoint)await conversations.saveReplyPreview(projectId,runId,checkpoint)
      await new AgentJobQueue(this.pool).enqueue(client,{id:randomUUID(),projectId,taskId:task.id,taskRunId:runId,
        sessionId:input.session.id,actorId,idempotencyKey:`director:${serviceKey}:${input.key}`,payloadHash:digest})
      const result={projectId,conversationId:conversation.id,canvasId:conversation.canvasId,messageId,taskId:task.id,runId}
      await repos.journal.recordReceipt(projectId,{id:randomUUID(),service:serviceKey,operationName:operation,actorId,
        idempotencyKey:input.key,payloadHash:digest,resultSnapshot:result,committedAt:at})
      await new SecurityAuditService(client).record({actorId,projectId,action:'post.director-turn',resourceType:'task-run',resourceId:runId,result:'success',requestId:input.requestId})
      return result
    })
  }
}

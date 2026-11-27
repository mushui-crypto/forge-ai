import {AgentJobQueue} from '../agent-runtime/job-queue.ts'
import {stageGeometry} from '../../../../src/production/domain.ts'
import {saveTaskReview} from './task-reviews.ts'
import {taskAttempts} from './agent-task.ts'
import {requirements,resultStates} from './board-results.ts'
import {isDeepStrictEqual} from 'node:util'
import {randomUUID,createHash} from 'node:crypto'
import type {PoolClient} from 'pg'
import type {CanvasPlan,PlanGroup,ProductionTask} from '../../../../src/production/domain.ts'
import type {PostgresRepositorySet} from '../../persistence/postgres.ts'
import {ProductionPlanError,ProductionPlans,parseProductionTasks} from './service.ts'

const invalid=(message:string):never=>{throw new ProductionPlanError(422,'INVALID_PLAN',message)}
const conflict=():never=>{throw new ProductionPlanError(409,'PLAN_CONFLICT','制作规划已更新，请重新读取。')}
const obj=(v:unknown):Record<string,unknown>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:invalid('需要对象。')
const str=(v:unknown,max:number)=>typeof v==='string'&&v.trim()&&v.length<=max?v.trim():invalid('字段为空或超过长度限制。')
const list=(v:unknown,max:number)=>Array.isArray(v)&&v.length<=max?v:invalid('列表无效。')
const xy=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=1e7?v:invalid('位置无效。')
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
export async function canvasPlans(db:PoolClient,project:string,canvas:string,actor?:string):Promise<CanvasPlan[]> {
  const plans=(await db.query<CanvasPlan>(`SELECT id,title,draft_version,head_revision,draft FROM production_plans
    WHERE project_id=$1 AND draft->'board'->>'canvasId'=$2 AND archived_at IS NULL ORDER BY created_at,id`,[project,canvas])).rows
  if(actor)for(const p of plans)p.results=await resultStates(db,project,actor,p)
  return plans
}

function newGroup(id:string,name:unknown,description:unknown,x:number,y:number):PlanGroup {
  return {id,title:str(name,160),description:str(description,1000),parentGroupId:null,x,y,collapsed:false}
}
function arrange(groups:PlanGroup[],tasks:ProductionTask[],x:number,y:number){
  for(const group of groups){
    group.x=x+340
    group.y=y
    y+=stageGeometry(tasks.filter(task=>task.groupId===group.id).length).height+32
  }
}
function createBoard(raw:unknown,canvasId:string,source:string,x:number){
  const v=obj(raw)
  const fields=(o:Record<string,unknown>,keys:string[])=>{
    if(Object.keys(o).length!==keys.length||keys.some(key=>!Object.hasOwn(o,key)))invalid('规划字段与合同不符。')
  }
  fields(v,['schemaVersion','title','goal','groups','tasks'])
  if(v.schemaVersion!==1)invalid('未知规划格式。')
  const groups=list(v.groups,30),tasks=list(v.tasks,80)
  if(!groups.length||!tasks.length)invalid('至少需要一个阶段和任务。')
  function ids(rows:unknown[]){
    const map=new Map(rows.map(row=>[str(obj(row).key,160),randomUUID()]))
    if(map.size!==rows.length)invalid('标识重复。')
    return map
  }
  const groupIds=ids(groups),taskIds=ids(tasks)
  const stages=groups.map((raw,i)=>{const g=obj(raw);fields(g,['key','title','description','parentKey']);if(g.parentKey!==null)invalid('仅支持单层阶段。')
    return newGroup(groupIds.get(str(g.key,160))!,g.title,g.description,x+340*i,240)})
  const entries=tasks.map(raw=>{const t=obj(raw);fields(t,['key','groupKey','title','instructions','expectedOutput','completionCriteria','dependsOn','phase']);return {id:taskIds.get(str(t.key,160)),title:t.title,instructions:str(t.instructions,2400),
    groupId:groupIds.get(str(t.groupKey,160))??invalid('找不到任务阶段。'),expectedOutput:str(t.expectedOutput,200),completionCriteria:str(t.completionCriteria,200),
    dependsOn:list(t.dependsOn,79).map(id=>taskIds.get(str(id,160))??invalid('找不到依赖。')),phase:t.phase,required:true,kind:'manual',workflowRef:null}})
  const title=str(v.title,160),goal=str(v.goal,1000)
  const parsed=parseProductionTasks(entries,true)
  arrange(stages,parsed,x,64)
  return {title,draft:{board:{layout:'rows' as const,canvasId,source,goal,groups:stages,x,y:64},brief:{intentText:goal,fields:{name:title,goal},materialIds:[]},tasks:parsed}}
}

const operationFields:Record<string,string[]>={
  'board.arrange':[],'group.add':['title','description'],'group.update':['title','description'],'group.layout':['x','y','collapsed'],'group.remove':[],
  'task.add':['title','instructions','completionCriteria','expectedOutput','groupId'],'task.remove':[],
  'task.update':['title','instructions','completionCriteria','expectedOutput'],'task.dependencies':['dependsOn'],'task.move':['groupId','beforeId'],
}
export function applyBoardOps(plan:CanvasPlan,raw:unknown){
  const {groups}=plan.draft.board,tasks=plan.draft.tasks
  const ops=list(raw,30)
  if(!ops.length)invalid('缺少变更。')
  for(const value of ops){
    const op=obj(value),action=str(op.action,32),id=str(op.id,160)
    const fields=operationFields[action]
    if(!fields||Object.keys(op).some(key=>!['action','id',...fields].includes(key)))invalid('变更包含未知字段。')
    const group=groups.find(g=>g.id===id),task=tasks.find(t=>t.id===id)
    switch(action){
      case 'board.arrange':
        if(id!==plan.id)invalid('规划标识不匹配。')
        plan.draft.board.layout='rows'
        arrange(groups,tasks,plan.draft.board.x,plan.draft.board.y);break
      case 'group.add':
        if(group||groups.length>=30)invalid('无法新增阶段。')
        groups.push(newGroup(id,op.title,op.description,Math.max(plan.draft.board.x-340,...groups.map(g=>g.x))+340,240));break
      case 'group.update':
        if(!group)return invalid('阶段不存在。')
        if(op.title!==undefined)group.title=str(op.title,160)
        if(op.description!==undefined)group.description=str(op.description,1000)
        break
      case 'group.layout':
        if(!group)return invalid('阶段不存在。')
        if(op.x!==undefined){group.x=xy(op.x);group.y=xy(op.y)}
        if(typeof op.collapsed==='boolean')group.collapsed=op.collapsed
        break
      case 'group.remove':
        if(!group)return invalid('阶段不存在。')
        groups.splice(groups.indexOf(group),1);break
      case 'task.add':
        if(task||plan.draft.board.retiredTaskIds?.includes(id))invalid('任务标识已使用。')
        tasks.push({id,title:str(op.title,160),groupId:str(op.groupId,160),instructions:str(op.instructions,2400),
          completionCriteria:str(op.completionCriteria,200),expectedOutput:str(op.expectedOutput,200),kind:'manual',required:true,phase:'production',workflowRef:null,dependsOn:[]});break
      case 'task.update':
        if(!task)return invalid('任务不存在。')
        for(const [field,max] of Object.entries({title:160,instructions:2400,completionCriteria:200,expectedOutput:200}) as [keyof Pick<ProductionTask,'title'|'instructions'|'completionCriteria'|'expectedOutput'>,number][]){
          if(op[field]!==undefined)task[field]=str(op[field],max)
        }
        break
      case 'task.dependencies':
        if(!task)return invalid('任务不存在。')
        task.dependsOn=list(op.dependsOn,79).map(v=>str(v,160));break
      case 'task.move':
        if(!task)return invalid('任务不存在。')
        task.groupId=str(op.groupId,160)
        if(op.beforeId!=null){
          const before=tasks.find(t=>t.id===op.beforeId&&t.groupId===task.groupId&&t!==task)
          if(!before)return invalid('排序目标无效。')
          tasks.splice(tasks.indexOf(task),1);tasks.splice(tasks.indexOf(before),0,task)
        }
        break
      case 'task.remove':
        if(!task)return invalid('任务不存在。')
        ;(plan.draft.board.retiredTaskIds??=[]).push(task.id)
        tasks.splice(tasks.indexOf(task),1);break
      default:invalid('不支持的规划变更。')
    }
  }
  if(tasks.some(t=>!groups.some(g=>g.id===t.groupId)))invalid('请先明确移动或移除阶段中的任务。')
  plan.draft.tasks=parseProductionTasks(tasks,false)
}

async function nextCanvasColumn(db:PoolClient,project:string,canvas:string,neighbors:CanvasPlan[]){
    const {rows:[bounds]}=await db.query("SELECT max((payload->'position'->>'x')::float8 + coalesce((payload->'size'->>'width')::float8,320)) AS edge FROM canvas_objects WHERE project_id=$1 AND document_id=$2",[project,canvas])
    return Math.max(64,Number(bounds.edge??0)+32,...neighbors.flatMap(p=>[p.draft.board.x+340,...p.draft.board.groups.map(g=>g.x+(p.draft.board.layout==='rows'?stageGeometry(p.draft.tasks.filter(t=>t.groupId===g.id).length).width+32:340))]))
}

export async function boardCommand(db:PoolClient,repos:PostgresRepositorySet,project:string,canvas:string,actor:string,key:string,body:Record<string,unknown>){
  const exists=await db.query('SELECT 1 FROM canvas_documents WHERE project_id=$1 AND id=$2 FOR UPDATE',[project,canvas])
  if(!exists.rowCount)throw new ProductionPlanError(404,'NOT_FOUND','画布不存在。')
  const service='ProductionPlanCanvas',receipt=digest([actor,key]),hash=digest([canvas,body])
  const old=await repos.journal.findReceipt(project,service,'write',receipt)
  if(old){if(old.payload_hash!==hash)conflict();return old.result_snapshot}
  let planId:string,draftVersion:number|undefined,reviewOnly=false
  if(body.action==='create'){
    const neighbors=await canvasPlans(db,project,canvas)
    const previous=typeof body.sourceMessageId==='string'&&neighbors.find(p=>p.draft.board.sourceMessageId===body.sourceMessageId)
    if(previous)return {planId:previous.id}
    const x=await nextCanvasColumn(db,project,canvas,neighbors)
    const {title,draft}=createBoard(body.plan,canvas,str(body.source,48000),x)
    if(body.sourceMessageId)Object.assign(draft.board,{sourceMessageId:str(body.sourceMessageId,160)})
    planId=randomUUID()
    await db.query('INSERT INTO production_plans(project_id,id,creator_user_id,title,draft) VALUES($1,$2,$3,$4,$5)',[project,planId,actor,title,draft])
  }else if(body.action==='patch'){
    planId=str(body.planId,160)
    const {rows:[plan]}=await db.query<CanvasPlan>(`SELECT id,title,draft_version,draft,head_revision FROM production_plans
      WHERE project_id=$1 AND id=$2 AND draft->'board'->>'canvasId'=$3 AND archived_at IS NULL FOR UPDATE`,[project,planId,canvas])
    if(!plan)throw new ProductionPlanError(404,'NOT_FOUND','找不到此画布中的规划。')
    if(plan.draft_version!==body.expectedDraftVersion)conflict()
    if(body.approveOutput!==undefined){
      const input=obj(body.approveOutput)
      const attempt=(await taskAttempts(db,project,planId)).find(a=>a.runId===input.runId&&a.taskId===input.taskId)
      const output=attempt?.outputs.find(o=>o.id===input.outputId)
      if(!attempt||!output||attempt.revision!==plan.head_revision||attempt.state!=='completed')return invalid('成果不可确认。')
      const current=plan.draft.tasks.find(t=>t.id===attempt.taskId)
      const head=(await db.query('SELECT snapshot FROM production_plan_revisions WHERE project_id=$1 AND plan_id=$2 AND revision=$3',[project,planId,attempt.revision])).rows[0]
      if(!current||JSON.stringify(head?.snapshot.tasks.find((t:ProductionTask)=>t.id===attempt.taskId))!==JSON.stringify(current))return invalid('请先发布当前任务。')
      const scope={projectId:project,planId,planRevision:attempt.revision,taskId:attempt.taskId}
      const {rows:[latest]}=await db.query<{revision:number}>(`SELECT coalesce(max(revision),0) revision FROM production_task_review_revisions
        WHERE project_id=$1 AND plan_id=$2 AND plan_revision=$3 AND task_id=$4`,[project,planId,attempt.revision,attempt.taskId])
      await saveTaskReview(db,repos,scope,actor,key,{expectedRevision:latest!.revision,decision:'approve',
        choices:[{outputId:output.id,role:'primary'}],reason:'确认并设为主要成果'})
      reviewOnly=true
    }else if(body.pin!==undefined){
      const input=obj(body.pin),task=plan.draft.tasks.find(t=>t.id===input.taskId)
      if(!task||task.kind!=='manual'||!plan.head_revision)return invalid('请先发布人工任务。')
      const {rows:[rev]}=await db.query('SELECT snapshot FROM production_plan_revisions WHERE project_id=$1 AND plan_id=$2 AND revision=$3',[project,planId,plan.head_revision])
      const published=rev?.snapshot.tasks.find((t:ProductionTask)=>t.id===task.id)
      if(!published||requirements(published)!==requirements(task))return invalid('请先发布当前任务要求。')
      const {rows:[v]}=await db.query(`SELECT a.payload->>'name' AS name,v.material_ref->>'id' AS material,v.version_number AS number FROM asset_versions v JOIN assets a ON a.project_id=v.project_id AND a.id=v.asset_id
        WHERE v.project_id=$1 AND v.asset_id=$2 AND v.id=$3 AND a.deleted_at IS NULL FOR SHARE OF a,v`,[project,str(input.assetId,160),str(input.versionId,160)])
      if(!v)throw new ProductionPlanError(404,'NOT_FOUND','资产版本不可用。')
      const pins=plan.draft.board.pins??=[]
      if(pins.filter(p=>p.taskId===task.id).length>=24&&!pins.some(p=>p.taskId===task.id&&p.versionId===input.versionId))return invalid('最多关联 24 个成果。')
      for(const pin of pins)if(pin.taskId===task.id)pin.primary=false
      const existing=pins.find(p=>p.taskId===task.id&&p.versionId===input.versionId)
      const history=plan.draft.board.assetSelections??=[]
      const previous=history.filter(s=>s.taskId===task.id).at(-1)
      if(!previous||previous.versionId!==input.versionId||previous.planRevision!==plan.head_revision)
        history.push({taskId:task.id,requirements:requirements(task),revision:(previous?.revision??0)+1,planRevision:plan.head_revision,versionId:String(input.versionId)})
      if(existing)existing.primary=true
      else pins.push({taskId:task.id,assetId:String(input.assetId),versionId:String(input.versionId),versionNumber:Number(v.number),name:v.name,materialId:v.material,planRevision:plan.head_revision,requirements:requirements(task),primary:true})
     }else if(body.workflow!==undefined){
      const input=obj(body.workflow),t=plan.draft.tasks.find(t=>t.id===input.taskId)
      if(!t)return invalid('任务不存在。')
      if(input.reference===null){t.kind='manual';t.workflowRef=null}
      else{
        const ref=obj(input.reference)
        if(!Number.isSafeInteger(ref.revision)||Number(ref.revision)<1)return invalid('Workflow 版本无效。')
        t.kind='workflow';t.workflowRef={definitionId:str(ref.definitionId,160),revision:Number(ref.revision)}
        await new ProductionPlans(db,project).validateWorkflowReferences([t])
      }
    }else{
      const removes=list(body.ops,30).map(obj).filter(op=>op.action==='task.remove').map(op=>str(op.id,160))
      if(removes.length&&body.confirmResultRemoval!==true){
        const hasPin=plan.draft.board.pins?.some(pin=>removes.includes(pin.taskId))
        const selected=await db.query('SELECT 1 FROM production_task_selection_items WHERE project_id=$1 AND plan_id=$2 AND task_id=ANY($3::text[]) UNION ALL SELECT 1 FROM production_task_executions WHERE project_id=$1 AND plan_id=$2 AND task_id=ANY($3::text[]) LIMIT 1',[project,planId,removes])
        if(hasPin||selected.rowCount||(await taskAttempts(db,project,planId)).some(a=>removes.includes(a.taskId)))throw new ProductionPlanError(409,'RESULT_REMOVAL_CONFIRMATION','任务有关联成果。请明确确认移除该任务，已有成果仍保留。')
      }
      const previousGroups=new Set(plan.draft.board.groups.map(group=>group.id))
      applyBoardOps(plan,body.ops)
      const added=plan.draft.board.groups.filter(group=>!previousGroups.has(group.id))
      if(added.length&&plan.draft.board.layout==='rows'){
        const board=plan.draft.board
        const bottom=Math.max(board.y,...board.groups.filter(g=>previousGroups.has(g.id)).map(g=>g.y+stageGeometry(plan.draft.tasks.filter(t=>t.groupId===g.id).length).height+32))
        arrange(added,plan.draft.tasks,board.x,bottom)
      }else if(added.length){
        const neighbors=(await canvasPlans(db,project,canvas)).filter(other=>other.id!==plan.id)
        const start=Math.max(await nextCanvasColumn(db,project,canvas,neighbors),plan.draft.board.x,...plan.draft.board.groups.filter(g=>previousGroups.has(g.id)).map(g=>g.x+340))
        added.forEach((group,index)=>{group.x=start+index*340})
      }
    }
    draftVersion=reviewOnly?plan.draft_version:plan.draft_version+1
    if(!reviewOnly)await db.query('UPDATE production_plans SET draft=$3,draft_version=draft_version+1,updated_at=now() WHERE project_id=$1 AND id=$2',[project,planId,plan.draft])
  }else return invalid('未知命令。')
  const result={planId,draftVersion}
  await repos.journal.recordReceipt(project,{id:randomUUID(),service,operationName:'write',idempotencyKey:receipt,payloadHash:hash,resultSnapshot:result,actorId:actor,committedAt:new Date().toISOString()})
  return result
}

async function cancelUndispatchedPlanWork(db:PoolClient,project:string,id:string,actor:string){
  // Claimed jobs use the first-dispatch guard. PostgreSQL rechecks the
  // queue state if a claim races with this statement.
  const queued=await db.query<{id:string}>(`SELECT j.id FROM server_agent_jobs j JOIN production_task_executions e
    ON e.project_id=j.project_id AND e.task_run_id=j.task_run_id
    WHERE e.project_id=$1 AND e.plan_id=$2 AND j.state IN ('queued','paused')
    FOR NO KEY UPDATE OF j`,[project,id])
  for(const job of queued.rows)await AgentJobQueue.setControlInTransaction(db,project,job.id,actor,'cancel')
  await db.query(`UPDATE production_batch_items i SET rejection_code='PLAN_ARCHIVED'
    FROM production_batches b WHERE i.project_id=b.project_id AND i.batch_id=b.id AND b.project_id=$1 AND b.plan_id=$2
    AND i.task_run_id IS NULL AND i.execution_id IS NULL AND i.rejection_code IS NULL`,[project,id])
}

// This runs inside the same transaction as the regular canvas patch. Receipts
// hold the authoritative inverse so clients cannot submit arbitrary draft JSON.
export async function editCanvasPlans(db:PoolClient,repos:PostgresRepositorySet,project:string,canvas:string,actor:string,key:string,raw:unknown){
  const body=obj(raw)
  const service='CanvasPlanEdit'
  const receipt=digest([actor,canvas,key])
  let changes: {planId:string;version:number;draft:CanvasPlan['draft'];archivedAt:string|null;expectedDraft:CanvasPlan['draft'];expectedArchived:boolean}[]=[]
  await db.query('SELECT id FROM canvas_documents WHERE project_id=$1 AND id=$2 FOR UPDATE',[project,canvas])
  if(body.inverse!==undefined){
    if(body.plans!==undefined)invalid('撤销或重做不能同时指定其他规划变更。')
    const prior=await repos.journal.findReceipt(project,service,'inverse',str(body.inverse,64))
    if(!prior||prior.payload?.actorId!==actor){throw new ProductionPlanError(404,'NOT_FOUND','找不到此画布的历史操作。')}
    const snapshot=prior.result_snapshot as {canvas:string;changes:typeof changes}
    if(snapshot.canvas!==canvas)invalid('历史操作不属于此画布。')
    changes=snapshot.changes
  }
  const targets=body.inverse!==undefined?changes.map(change=>({id:change.planId,version:change.version})):list(body.plans,100).map(obj)
  const seen=new Set<string>()
  const inverse:typeof changes=[]
  for(const target of targets){
    const id=str(target.id,160)
    if(seen.has(id))invalid('规划操作重复。')
    seen.add(id)
    const {rows:[plan]}=await db.query<CanvasPlan & {archived_at:string|null}>(`SELECT id,title,draft,draft_version,head_revision,archived_at
      FROM production_plans WHERE project_id=$1 AND id=$2 AND draft->'board'->>'canvasId'=$3 FOR UPDATE`,[project,id,canvas])
    const restored=changes.find(change=>change.planId===id)
    if(!plan||(!restored&&plan.draft_version!==target.version)||
      (restored&&(!isDeepStrictEqual(restored.expectedDraft,plan.draft)||restored.expectedArchived!==Boolean(plan.archived_at))))conflict()
    const before=structuredClone(plan.draft)
    const remember=(expectedDraft:CanvasPlan['draft'],expectedArchived:boolean)=>inverse.push({
      planId:id,version:plan.draft_version+1,draft:before,archivedAt:plan.archived_at,expectedDraft,expectedArchived,
    })
    if(restored){
      remember(restored.draft,Boolean(restored.archivedAt))
      await db.query('UPDATE production_plans SET draft=$3,archived_at=$4,draft_version=draft_version+1,updated_at=now() WHERE project_id=$1 AND id=$2',[project,id,restored.draft,restored.archivedAt])
      if(restored.archivedAt)await cancelUndispatchedPlanWork(db,project,id,actor)
      continue
    }
    if(plan.archived_at)conflict()
    const edit=obj(target)
    if(edit.remove===true){
      remember(plan.draft,true)
      await db.query('UPDATE production_plans SET archived_at=now(),draft_version=draft_version+1,updated_at=now() WHERE project_id=$1 AND id=$2',[project,id])
      await cancelUndispatchedPlanWork(db,project,id,actor)
      continue
    }
    const groups=new Set(list(edit.groups??[],100).map(value=>str(value,160)))
    const tasks=new Set(list(edit.tasks??[],500).map(value=>str(value,160)))
    const board=plan.draft.board
    if([...groups].some(group=>!board.groups.some(item=>item.id===group))||
       [...tasks].some(task=>!plan.draft.tasks.some(item=>item.id===task)))conflict()
    for(const task of plan.draft.tasks)if(groups.has(task.groupId??""))tasks.add(task.id)
    board.retiredTaskIds=[...new Set([...(board.retiredTaskIds??[]),...tasks])]
    plan.draft.tasks=parseProductionTasks(plan.draft.tasks.filter(task=>!tasks.has(task.id))
      .map(task=>({...task,dependsOn:task.dependsOn.filter(dependency=>!tasks.has(dependency))})),false)
    board.groups=board.groups.filter(group=>!groups.has(group.id)).map(group=>
      group.parentGroupId&&groups.has(group.parentGroupId)?{...group,parentGroupId:null}:group)
    for(const rawMove of list(edit.moves??[],100)){
      const move=obj(rawMove)
      const node=move.groupId===undefined?board:board.groups.find(group=>group.id===move.groupId)
      if(!node)throw new ProductionPlanError(409,'PLAN_CONFLICT','阶段已变更，请重新读取。')
      node.x=xy(move.x)
      node.y=xy(move.y)
    }
    remember(plan.draft,false)
    await db.query('UPDATE production_plans SET draft=$3,draft_version=draft_version+1,updated_at=now() WHERE project_id=$1 AND id=$2',[project,id,plan.draft])
  }
  await repos.journal.recordReceipt(project,{id:randomUUID(),service,operationName:'inverse',idempotencyKey:receipt,
    payloadHash:digest(body),actorId:actor,resultSnapshot:{canvas,changes:inverse},committedAt:new Date().toISOString()})
  return receipt
}

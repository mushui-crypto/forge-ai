import {randomUUID,createHash} from 'node:crypto'
import type {PoolClient} from 'pg'
import type {CanvasPlan,PlanGroup,ProductionTask} from '../../../../src/production/domain.ts'
import type {PostgresRepositorySet} from '../../persistence/postgres.ts'
import {ProductionPlanError,parseProductionTasks} from './service.ts'

const invalid=(message:string):never=>{throw new ProductionPlanError(422,'INVALID_PLAN',message)}
const conflict=():never=>{throw new ProductionPlanError(409,'PLAN_CONFLICT','制作规划已更新，请重新读取。')}
const obj=(v:unknown):Record<string,unknown>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:invalid('需要对象。')
const str=(v:unknown,max:number)=>typeof v==='string'&&v.trim()&&v.length<=max?v.trim():invalid('字段为空或超过长度限制。')
const list=(v:unknown,max:number)=>Array.isArray(v)&&v.length<=max?v:invalid('列表无效。')
const xy=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=1e7?v:invalid('位置无效。')
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
export async function canvasPlans(db:PoolClient,project:string,canvas:string):Promise<CanvasPlan[]> {
  return (await db.query<CanvasPlan>(`SELECT id,title,draft_version,head_revision,draft FROM production_plans
    WHERE project_id=$1 AND draft->'board'->>'canvasId'=$2 ORDER BY created_at,id`,[project,canvas])).rows
}

function newGroup(id:string,name:unknown,description:unknown,x:number,y:number):PlanGroup {
  return {id,title:str(name,160),description:str(description,1000),parentGroupId:null,x,y,collapsed:false}
}
function createBoard(raw:unknown,canvasId:string,source:string,x:number){
  const v=obj(raw),groups=list(v.groups,30),tasks=list(v.tasks,80)
  if(!groups.length||!tasks.length)invalid('至少需要一个阶段和任务。')
  function ids(rows:unknown[]){
    const map=new Map(rows.map(row=>[str(obj(row).key,160),randomUUID()]))
    if(map.size!==rows.length)invalid('标识重复。')
    return map
  }
  const groupIds=ids(groups),taskIds=ids(tasks)
  const stages=groups.map((raw,i)=>{const g=obj(raw);if(g.parentKey!=null)invalid('仅支持单层阶段。')
    return newGroup(groupIds.get(str(g.key,160))!,g.title,g.description,x+340*i,240)})
  const entries=tasks.map(raw=>{const t=obj(raw);return {id:taskIds.get(str(t.key,160)),title:t.title,instructions:t.instructions,
    groupId:groupIds.get(str(t.groupKey,160))??invalid('找不到任务阶段。'),expectedOutput:t.expectedOutput,completionCriteria:t.completionCriteria,
    dependsOn:list(t.dependsOn,79).map(id=>taskIds.get(str(id,160))??invalid('找不到依赖。')),phase:t.phase??'production',required:true,kind:'manual',workflowRef:null}})
  const title=str(v.title,160),goal=str(v.goal,1000)
  return {title,draft:{board:{canvasId,source,goal,groups:stages,x,y:64},brief:{intentText:goal,fields:{name:title,goal},materialIds:[]},tasks:parseProductionTasks(entries,true)}}
}

export function applyBoardOps(plan:CanvasPlan,raw:unknown){
  const {groups}=plan.draft.board,tasks=plan.draft.tasks
  const ops=list(raw,30)
  if(!ops.length)invalid('缺少变更。')
  for(const value of ops){
    const op=obj(value),action=str(op.action,32),id=str(op.id,160)
    const group=groups.find(g=>g.id===id),task=tasks.find(t=>t.id===id)
    switch(action){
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
        if(task)invalid('任务已存在。')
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
        if(op.beforeId!==undefined){
          const before=tasks.find(t=>t.id===op.beforeId&&t.groupId===task.groupId&&t!==task)
          if(!before)return invalid('排序目标无效。')
          tasks.splice(tasks.indexOf(task),1);tasks.splice(tasks.indexOf(before),0,task)
        }
        break
      case 'task.remove':
        if(!task)return invalid('任务不存在。')
        tasks.splice(tasks.indexOf(task),1);break
      default:invalid('不支持的规划变更。')
    }
  }
  if(tasks.some(t=>!groups.some(g=>g.id===t.groupId)))invalid('请先明确移动或移除阶段中的任务。')
  plan.draft.tasks=parseProductionTasks(tasks,false)
}

export async function boardCommand(db:PoolClient,repos:PostgresRepositorySet,project:string,canvas:string,actor:string,key:string,body:Record<string,unknown>){
  const exists=await db.query('SELECT 1 FROM canvas_documents WHERE project_id=$1 AND id=$2 FOR UPDATE',[project,canvas])
  if(!exists.rowCount)throw new ProductionPlanError(404,'NOT_FOUND','画布不存在。')
  const service='ProductionPlanCanvas',receipt=digest([actor,key]),hash=digest([canvas,body])
  const old=await repos.journal.findReceipt(project,service,'write',receipt)
  if(old){if(old.payload_hash!==hash)conflict();return old.result_snapshot}
  let planId:string
  if(body.action==='create'){
    const neighbors=await canvasPlans(db,project,canvas)
    const {rows:[bounds]}=await db.query("SELECT max((payload->'position'->>'x')::float8 + coalesce((payload->'size'->>'width')::float8,320)) AS edge FROM canvas_objects WHERE project_id=$1 AND document_id=$2",[project,canvas])
    const x=Math.max(64,Number(bounds.edge??0)+32,...neighbors.flatMap(p=>[p.draft.board.x+340,...p.draft.board.groups.map(g=>g.x+340)]))
    const {title,draft}=createBoard(body.plan,canvas,str(body.source,48000),x)
    planId=randomUUID()
    await db.query('INSERT INTO production_plans(project_id,id,creator_user_id,title,draft) VALUES($1,$2,$3,$4,$5)',[project,planId,actor,title,draft])
  }else if(body.action==='patch'){
    planId=str(body.planId,160)
    const {rows:[plan]}=await db.query<CanvasPlan>(`SELECT id,title,draft_version,draft,head_revision FROM production_plans
      WHERE project_id=$1 AND id=$2 AND draft->'board'->>'canvasId'=$3 FOR UPDATE`,[project,planId,canvas])
    if(!plan)throw new ProductionPlanError(404,'NOT_FOUND','找不到此画布中的规划。')
    if(plan.draft_version!==body.expectedDraftVersion)conflict()
    applyBoardOps(plan,body.ops)
    await db.query('UPDATE production_plans SET draft=$3,draft_version=draft_version+1,updated_at=now() WHERE project_id=$1 AND id=$2',[project,planId,plan.draft])
  }else return invalid('未知命令。')
  const result={planId}
  await repos.journal.recordReceipt(project,{id:randomUUID(),service,operationName:'write',idempotencyKey:receipt,payloadHash:hash,resultSnapshot:result,actorId:actor,committedAt:new Date().toISOString()})
  return result
}

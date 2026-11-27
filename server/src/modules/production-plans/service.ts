import {appliedProposalSources,freezeRevisionLineage} from './lineage.ts'
import {createHash, randomUUID} from 'node:crypto'
import type {PoolClient} from 'pg'
import {briefFields, productionPhases, type Brief, type Draft, type PlanSummary, type ProductionTask} from '../../../../src/production/domain.ts'
import type {PostgresRepositorySet} from '../../persistence/postgres.ts'

export class ProductionPlanError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

const invalid = (message: string): never => { throw new ProductionPlanError(422, 'INVALID_PLAN', message) }
const missing = (): never => { throw new ProductionPlanError(404, 'NOT_FOUND', '制作计划或引用不存在。') }
const conflict = (message: string): never => { throw new ProductionPlanError(409, 'PLAN_CONFLICT', message) }
const summary = 'id,title,project_id,draft_version,brief_revision,head_revision,creator_user_id,created_at,updated_at'
const emptyDraft: Draft = {brief:{intentText:'',fields:{},materialIds:[]},tasks:[]}

type PlanRow = PlanSummary & { draft: Draft }
type Command = 'create' | 'draft' | 'confirm-brief' | 'commit'

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid('需要有效的对象。')
  return value as Record<string, unknown>
}

function string(value: unknown, label: string, limit: number, required = false): string {
  if (typeof value !== 'string' || value.length > limit || required && !value.trim()) return invalid(label + '无效。')
  return value.trim()
}

function positive(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 2147483647) return invalid('版本号无效。')
  return value
}

function array(value: unknown, limit: number): unknown[] {
  if (!Array.isArray(value) || value.length > limit) return invalid('列表格式无效或超出数量限制。')
  return value
}

function parseBrief(value: unknown): Brief {
  const brief = object(value)
  const fields = Object.fromEntries(Object.entries(object(brief.fields)).map(([key, field]) => {
    if (!Object.hasOwn(briefFields,key)) return invalid('未知的创作需求字段。')
    return [key,string(field,briefFields[key as keyof typeof briefFields],1000)]
  }))
  const materialIds = [...new Set(array(brief.materialIds,30).map(id=>string(id,'素材 ID',160,true)))]
  return {intentText:string(brief.intentText,'创作需求',8000),fields,materialIds}
}

export function parseProductionTasks(value: unknown, finalize: boolean): ProductionTask[] {
  const tasks = array(value,80).map((item):ProductionTask=>{
    const task = object(item)
    const {phase,kind,required} = task
    if (typeof phase !== 'string' || !Object.hasOwn(productionPhases,phase) || (kind !== 'manual' && kind !== 'workflow') || typeof required !== 'boolean'||task.reviewRequired!==undefined&&typeof task.reviewRequired!=='boolean') return invalid('任务阶段、类型或必做状态无效。')
    const ref = task.workflowRef == null ? null : object(task.workflowRef)
    if (kind === 'manual' && ref || finalize && kind === 'workflow' && !ref) return invalid('任务的 Workflow 引用无效。')
    return {
      ...(task.groupId === undefined ? {} : {groupId:string(task.groupId,'集合',160,true),
        expectedOutput:string(task.expectedOutput,'预期成果',200),completionCriteria:string(task.completionCriteria,'完成条件',200)}),
      ...(task.reviewRequired!==undefined||task.groupId!==undefined?{reviewRequired:task.reviewRequired??true}:{}),
      id:string(task.id,'任务 ID',160,true), phase:phase as ProductionTask['phase'],kind,required,
      title:string(task.title,'任务标题',160,finalize),instructions:string(task.instructions,'任务说明',2400),
      dependsOn:array(task.dependsOn,79).map(id=>string(id,'依赖 ID',160,true)),
      workflowRef:ref ? {definitionId:string(ref.definitionId,'Workflow ID',160,true),revision:positive(ref.revision)} : null,
    }
  })
  productionDependencyOrder(tasks)
  return tasks
}

export function productionDependencyOrder(tasks:ProductionTask[]):ProductionTask[] {
  const byId = new Map(tasks.map(task=>[task.id,task]))
  if (byId.size !== tasks.length) return invalid('任务 ID 重复。')
  const visiting = new Set<string>(), visited = new Set<string>()
  const ordered:ProductionTask[]=[]
  function visit(id: string) {
    if (visited.has(id)) return
    const task = byId.get(id)
    if (!task || visiting.has(id)) return invalid('任务依赖中存在循环或缺失任务。')
    if (new Set(task.dependsOn).size !== task.dependsOn.length) return invalid('同一任务的依赖重复。')
    visiting.add(id)
    task.dependsOn.forEach(visit)
    visiting.delete(id)
    visited.add(id)
    ordered.push(task)
  }
  tasks.forEach(task=>visit(task.id))
  return ordered
}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_key,item:unknown) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([left],[right])=>left < right ? -1 : left > right ? 1 : 0))
    : item)
}

export class ProductionPlans {
  private readonly db: PoolClient
  private readonly projectId: string

  constructor(db: PoolClient, projectId: string) {
    this.db = db
    this.projectId = projectId
  }

  async list() {
    const {rows} = await this.db.query<PlanSummary>(`SELECT ${summary} FROM production_plans WHERE project_id=$1 AND archived_at IS NULL ORDER BY updated_at DESC,id`,[this.projectId])
    return {plans:rows}
  }

  private async plan(id: string, lock = false) {
    const {rows} = await this.db.query<PlanRow>(`SELECT ${summary},draft FROM production_plans WHERE project_id=$1 AND id=$2${lock?' AND archived_at IS NULL FOR UPDATE':''}`,[this.projectId,id])
    return rows[0] ?? missing()
  }

  private async confirmed(id: string, revision: number | null) {
    if (revision === null) return null
    const {rows} = await this.db.query<{snapshot:{brief:Brief}}>('SELECT snapshot FROM production_brief_revisions WHERE project_id=$1 AND plan_id=$2 AND revision=$3',[this.projectId,id,revision])
    return rows[0]?.snapshot.brief ?? null
  }

  async briefRevision(id: string, revision: number) {
    const plan = await this.plan(id)
    if (plan.brief_revision === null) throw new ProductionPlanError(409, 'BRIEF_UNCONFIRMED', 'No confirmed Brief revision.')
    const brief = await this.confirmed(id, revision) ?? missing()
    return {projectId:this.projectId,planId:id,briefRevision:revision,intentText:brief.intentText,fields:brief.fields,
      materials:brief.materialIds.map(materialId=>({projectId:this.projectId,materialId})),contentTrust:'untrusted' as const}
  }

  async revisionContext(id: string, revision: number) {
    const plan = await this.plan(id)
    if (plan.head_revision === null) throw new ProductionPlanError(409, 'PLAN_UNSUBMITTED', 'No formal Plan revision.')
    const {rows} = await this.db.query<{brief_revision:number;snapshot:{title:string;tasks:ProductionTask[]}}>(
      'SELECT brief_revision,snapshot FROM production_plan_revisions WHERE project_id=$1 AND plan_id=$2 AND revision=$3',
      [this.projectId,id,revision])
    const {brief_revision,snapshot} = rows[0] ?? missing()
    const topologicalTaskIds = productionDependencyOrder(snapshot.tasks).map(task=>task.id)
    return {projectId:this.projectId,planId:id,revision,briefRevision:brief_revision,title:snapshot.title,
      tasks:snapshot.tasks,dependencies:{topologicalTaskIds,edgeCount:snapshot.tasks.reduce((count,task)=>count+task.dependsOn.length,0)},
      contentTrust:'untrusted' as const}
  }

  async detail(id: string, full: boolean) {
    const {draft,...plan} = await this.plan(id)
    if (!full) return plan
    const confirmed = await this.confirmed(id,plan.brief_revision)
    return {...plan,draft,briefConfirmed:confirmed !== null && canonical(confirmed)===canonical(draft.brief)}
  }

  async revisions(id: string, revision: number | null, full: boolean) {
    await this.plan(id)
    if (revision === null) {
      const {rows} = await this.db.query('SELECT revision,brief_revision,created_at FROM production_plan_revisions WHERE project_id=$1 AND plan_id=$2 ORDER BY revision DESC',[this.projectId,id])
      return {revisions:rows}
    }
    const {rows} = await this.db.query(`SELECT revision,brief_revision,created_at${full?',snapshot':''} FROM production_plan_revisions WHERE project_id=$1 AND plan_id=$2 AND revision=$3`,[this.projectId,id,revision])
    return rows[0] ?? missing()
  }

  async draftLineage(id:string){
    const {rows}=await this.db.query<{draft_version:number}>(
      'SELECT draft_version FROM production_plans WHERE project_id=$1 AND id=$2 FOR SHARE',[this.projectId,id])
    const plan=rows[0]??missing()
    return {draftVersion:plan.draft_version,...await appliedProposalSources(this.db,this.projectId,id,plan.draft_version)}
  }

  async revisionLineage(id:string,revision:number){
    const row=await this.revisions(id,revision,true)
    return {revision,lineage:row.snapshot.lineage??null}
  }

  private async materials(ids: string[], lock: boolean) {
    if (!ids.length) return
    const {rowCount} = await this.db.query(`SELECT material_id FROM material_metadata
      WHERE project_id=$1 AND material_id=ANY($2::text[]) AND storage_key IS NOT NULL
        AND payload->>'storageState' IN ('verified','referenced')
      ORDER BY material_id${lock?' FOR UPDATE':''}`,[this.projectId,ids])
    if (rowCount !== ids.length) missing()
  }

  async validateWorkflowReferences(tasks: ProductionTask[]) {
    const definitions = [...new Set(tasks.flatMap(task=>task.workflowRef?[task.workflowRef.definitionId]:[]))].sort()
    for (const id of definitions) {
      const {rows} = await this.db.query<{revision:number}>(`SELECT v.revision FROM workflow_definitions d
        JOIN workflow_definition_revisions v ON v.project_id=d.project_id AND v.definition_id=d.id
        WHERE d.project_id=$1 AND d.id=$2 AND d.archived_at IS NULL FOR SHARE OF d`,[this.projectId,id])
      const revisions = new Set(rows.map(row=>row.revision))
      if(tasks.some(({workflowRef})=>workflowRef?.definitionId===id&&!revisions.has(workflowRef.revision))) missing()
    }
  }

  async command(repos: PostgresRepositorySet, actor: string, key: string, action: Command, id: string | null, raw: unknown) {
    const body = object(raw)
    const fields = action==='create'?['title']:action==='draft'?['expectedDraftVersion','title','brief','tasks']:['expectedDraftVersion']
    if(Object.keys(body).some(field=>!fields.includes(field))) return invalid('制作计划请求包含不支持的字段。')
    const receiptService = 'ProductionPlans'
    const receiptKey = createHash('sha256').update(canonical([actor,key])).digest('hex')
    const payloadHash = createHash('sha256').update(canonical([action,id,body])).digest('hex')
    await this.db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[canonical([this.projectId,receiptService,receiptKey])])
    const old = await repos.journal.findReceipt(this.projectId,receiptService,'command',receiptKey)
    if (old) {
      if (old.payload_hash !== payloadHash) return conflict('此幂等键已用于其他制作计划请求。')
      return old.result_snapshot as {id:string;draftVersion:number}
    }
    const planId = id ?? randomUUID()
    let draftVersion = 1
    if (action === 'create') {
      const title = string(body.title,'计划名称',160,true)
      await this.db.query('INSERT INTO production_plans(project_id,id,creator_user_id,title,draft) VALUES($1,$2,$3,$4,$5)',[this.projectId,planId,actor,title,emptyDraft])
    } else {
      const plan = await this.plan(planId,true)
      if (positive(body.expectedDraftVersion) !== plan.draft_version) return conflict('草稿已更新，请读取最新版本。')
      const draft = plan.draft
      let {brief_revision:briefRevision,head_revision:headRevision,title} = plan
      if (action === 'draft') {
        title = string(body.title,'计划名称',160,true)
        const brief = parseBrief(body.brief)
        const tasks = parseProductionTasks(body.tasks,false)
        if (draft.board && (tasks.length!==draft.tasks.length||tasks.some(task=>!draft.tasks.some(previous=>previous.id===task.id))))
          return invalid('请通过制作画布增删任务，以保留成果关联。')
        if (draft.board && tasks.some(task=>!draft.board!.groups.some(group=>group.id===task.groupId)))
          return invalid('请在制作画布中添加或移动任务。')
        const addedMaterials = brief.materialIds.filter(materialId=>!draft.brief.materialIds.includes(materialId))
        await this.materials(addedMaterials,false)
        await this.validateWorkflowReferences(tasks)
        draft.brief = brief
        draft.tasks = tasks
      } else if (action === 'confirm-brief') {
        if (!draft.brief.intentText && !Object.values(draft.brief.fields).some(Boolean)) return invalid('请填写创作需求后确认。')
        await this.materials(draft.brief.materialIds,true)
        briefRevision = (briefRevision ?? 0)+1
        await this.db.query('INSERT INTO production_brief_revisions(project_id,plan_id,revision,snapshot) VALUES($1,$2,$3,$4)',
          [this.projectId,planId,briefRevision,{schemaVersion:1,brief:draft.brief,confirmedBy:actor}])
        for (const materialId of draft.brief.materialIds) {
          await repos.materials.saveReference(this.projectId,{id:randomUUID(),materialId,ownerType:'production_brief_revision',ownerId:planId,revision:briefRevision})
        }
      } else {
        const confirmed = await this.confirmed(planId,briefRevision)
        if (!confirmed || canonical(confirmed)!==canonical(draft.brief)) return conflict('请先确认当前创作需求。')
        await this.materials(confirmed.materialIds,false)
        const tasks = parseProductionTasks(draft.tasks,true)
        if (!tasks.length) return invalid('请至少添加一个任务。')
        await this.validateWorkflowReferences(tasks)
        const next = (headRevision ?? 0)+1
        const sources=await appliedProposalSources(this.db,this.projectId,planId,plan.draft_version)
        const publishedAt=(await this.db.query<{now:Date}>('SELECT now()')).rows[0]!.now.toISOString()
        const lineage=freezeRevisionLineage({...sources,tasks,draftVersion:plan.draft_version,publishedBy:actor,publishedAt})
        await this.db.query(`INSERT INTO production_plan_revisions(project_id,plan_id,revision,parent_revision,brief_revision,snapshot)
          VALUES($1,$2,$3,$4,$5,$6)`,[this.projectId,planId,next,headRevision,briefRevision,
          {schemaVersion:draft.board?2:1,title,tasks,brief:confirmed,createdBy:actor,lineage,...(draft.board?{board:draft.board}:{})}])
        headRevision = next
      }
      draftVersion = plan.draft_version+1
      await this.db.query(`UPDATE production_plans SET title=$3,draft=$4,draft_version=$5,brief_revision=$6,head_revision=$7,updated_at=now()
        WHERE project_id=$1 AND id=$2`,[this.projectId,planId,title,draft,draftVersion,briefRevision,headRevision])
    }
    const result = {id:planId,draftVersion}
    await repos.journal.recordReceipt(this.projectId,{id:randomUUID(),service:receiptService,operationName:'command',
      idempotencyKey:receiptKey,payloadHash,resultSnapshot:result,actorId:actor,committedAt:new Date().toISOString()})
    return result
  }
}

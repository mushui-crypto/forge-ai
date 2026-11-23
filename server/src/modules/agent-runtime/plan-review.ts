import type { PoolClient } from 'pg'
import { reviewTools } from '../../../../src/agent/plan-review-contract.ts'
import { validateServerToolInput, type ServerPlanStep } from './server-tool-contract.ts'
import { ServerToolRegistry } from './tool-registry.ts'
import type { ServerModeService } from '../server-mode/service.ts'
import { AuthorizationService } from '../authorization/service.ts'
import { IdentityError } from '../identity/service.ts'

type ReviewStep = ServerPlanStep & { description?: string }
const registry = new ServerToolRegistry(new AuthorizationService())
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const invalid = (message: string) => new IdentityError('VALIDATION', message, 422)

export function readReviewPlan(goal: unknown, value: unknown) {
  if (typeof goal !== 'string' || !goal.trim() || !Array.isArray(value) || value.length < 2 || value.length > 6)
    throw invalid('填写任务目标并保留 2–6 个步骤。')
  if (goal.trim().length > 1000) throw invalid('任务目标最多 1000 字。')
  const steps: ReviewStep[] = value.map((raw, index) => {
    const step = record(raw)
    const issue = (message:string) => invalid(`步骤 ${index+1} · ${message}`)
    const tool = reviewTools.find(name=>name===step.tool)
    if (!tool || tool === 'production_workflow.list' && record(step.input).mode !== 'revision')
      throw issue('修订只支持读取明确的制作 Brief、制作 Plan 或 Workflow 版本。')
    if (!validateServerToolInput(tool,step.input)) throw issue('工具参数不符合版本读取合同。')
    const {title,description,dependsOn,expectedOutput,completionCriteria}=step
    if (typeof title!=='string'||!title.trim()||title.length>120 ||
        description!==undefined&&(typeof description!=='string'||description.length>500) ||
        typeof expectedOutput!=='string'||expectedOutput.length>200 ||
        typeof completionCriteria!=='string'||completionCriteria.length>200)
      throw issue('检查名称、描述、预期产物或完成标准的长度。')
    if (!Array.isArray(dependsOn) || new Set(dependsOn).size !== dependsOn.length ||
        dependsOn.some(dep=>!Number.isInteger(dep)||dep<0||dep>=index))
      throw issue('依赖必须为互不重复的前置步骤。')
    return {id:`step-${index+1}`,title:title.trim(),description,tool,input:step.input,dependsOn,expectedOutput,completionCriteria}
  })
  return {goal:goal.trim(),steps}
}

export async function validateReviewResources(client: PoolClient, service:ServerModeService, projectId:string, actorId:string, steps: ReviewStep[]) {
  for (const [index,step] of steps.entries()) {
    try {
      await registry.execute({tool:step.tool,parameters:step.input,scope:{projectId,actorId,taskId:'',taskRunId:'',idempotencyKey:''},client,service})
    } catch (error) {
      const code = (error as {code?:string})?.code
      if (error instanceof IdentityError || ['NOT_FOUND','BRIEF_UNCONFIRMED','PLAN_UNSUBMITTED'].includes(code??''))
        throw invalid(`步骤 ${index+1} · 引用版本不可用或当前账号无权读取。`)
      throw error
    }
  }
}

export function isTaskCreator(task:unknown,userId:string):boolean {
  return record(task).createdByUserId===userId
}

export async function currentReviewValidation(client: PoolClient,service:ServerModeService,projectId:string,actorId:string,detail: {goal:string;steps:ReviewStep[]}) {
  try {
    const review=readReviewPlan(detail.goal,detail.steps)
    await validateReviewResources(client,service,projectId,actorId,review.steps)
    return {current:true} as const
  } catch(error) {
    if (error instanceof IdentityError && error.code==='VALIDATION') return {current:false,message:error.message} as const
    throw error
  }
}

import {createExportService} from './export/export-service.ts'
import type {MockAdapter,ServiceDependencies} from './shared.ts'
import {createProjectService} from './project/project-service.ts'
import {createCanvasService} from './canvas/canvas-service.ts'
import {createAssetService} from './asset/asset-service.ts'
import {createTaskService} from './task/task-service.ts'
import {createAgentService} from './agent/agent-service.ts'
import {createWorkflowService} from './workflow/workflow-service.ts'
import {createReviewService} from './review/review-service.ts'
import {createOperationRecoveryService} from './recovery/operation-recovery-service.ts'
import {createPrototypeService} from './agent/prototype-service.ts'
import type {ProviderAdapter} from '../ai/tokenbox-adapter.ts'

/** Construct the B04 service graph. Repository instances are bound per lock context at command entry. */
export function createServiceLayer(dependencies:ServiceDependencies,adapter?:MockAdapter,provider?:ProviderAdapter){
 const project=createProjectService(dependencies),canvas=createCanvasService(dependencies),asset=createAssetService(dependencies),task=createTaskService(dependencies),workflow=createWorkflowService(dependencies,task),review=createReviewService(dependencies,asset,task,workflow),agent=createAgentService(dependencies,task,asset,workflow,adapter,canvas,provider,project,review),prototype=createPrototypeService(provider)
 const exports=createExportService(dependencies)
 const recovery=createOperationRecoveryService(dependencies,{project,canvas,asset,task,workflow,review,exports,agent})
 return {project,canvas,asset,task,agent,prototype,workflow,review,exports,recovery}
}
export type ServiceLayer=ReturnType<typeof createServiceLayer>

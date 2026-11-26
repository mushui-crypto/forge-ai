import type { TokenBoxAdapter } from './modules/agent-runtime/tokenbox-adapter.ts'
import { createApiHandler } from './api/router.ts'
import type { ServerConfig } from './config/env.ts'
import type { Pool } from 'pg'
import type { WorkflowTextIntegration } from './modules/workflow-runtime/text-template.ts'
import type { WorkflowExecutionApi } from './modules/workflow-runtime/api.ts'
import type { ObjectStorageProvider } from './modules/storage/provider.ts'

export function createForgeApi(config: Pick<ServerConfig, 'corsOrigins' | 'maxBodyBytes' | 'environment' | 'sessionTtlSeconds' | 'sessionIdleSeconds' | 'loginFailureLimit' | 'loginFailureWindowSeconds' | 'registrationEnabled'>, pool?: Pool, workflowOptions?: ConstructorParameters<typeof WorkflowExecutionApi>[2], d2?: WorkflowTextIntegration, adapter?: TokenBoxAdapter, proposalFixture=false,storageProvider?:ObjectStorageProvider,productionBatchEnabled=false) {
  return { handle: createApiHandler(config, pool, workflowOptions,d2,adapter,proposalFixture,storageProvider,productionBatchEnabled) }
}

import { supportsImageSizeSelection } from '../../src/infrastructure/repository/workflow-image-sizes.ts'
import { createReadStream, existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createForgeApi } from './app.ts'
import { loadServerConfig } from './config/env.ts'
import { apiFailure } from './shared/api-response.ts'
import { createPostgresPool } from './persistence/postgres.ts'
import { IdentityService } from './modules/identity/service.ts'
import { startWorkerLoop } from './modules/worker/poll-loop.ts'
import { WorkflowScheduler } from './modules/workflow-runtime/scheduler.ts'
import {WorkflowExecutionApi} from './modules/workflow-runtime/api.ts'
import { ServerAgentRunner } from './modules/agent-runtime/runner.ts'
import {DirectorService} from './modules/agent-runtime/director.ts'
import {ProductionBatchCoordinator} from './modules/production-plans/batches.ts'
import { TokenBoxAdapter } from './modules/agent-runtime/tokenbox-adapter.ts'
import { createStorageProviderFromEnvironment } from './modules/storage/provider.ts'
import { MaterialDerivativeRunner } from './modules/storage/derivative-runner.ts'
import { getTokenBoxConfig, imageRequestTimeout } from '../tokenbox-gateway.mjs'
import { importDefaultProvidersFromEnv, remediateLegacyProviderKeyPreviews } from './modules/admin/provider-repository.ts'
import { createRouteResolver, imageSizeSelectionModels } from './modules/admin/route-resolver.ts'
import { createD2TextRuntime, type WorkflowTextProvider, type WorkflowImagePolicy } from './modules/workflow-runtime/d2-text.ts'
import { MembershipService } from './modules/membership/service.ts'
import type { Pool } from 'pg'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

function loadLocalEnvironment(): void {
  if (typeof process.loadEnvFile !== 'function') return
  for (const filename of ['.env', '.env.postgres']) {
    const envPath = path.join(root, filename)
    if (existsSync(envPath)) process.loadEnvFile(envPath)
  }
}

function writeJsonError(response: import('node:http').ServerResponse, status: number, code: string, message: string, requestId: string): void {
  if (response.headersSent) { response.destroy(); return }
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-request-id': requestId })
  response.end(JSON.stringify(apiFailure(code, message, requestId)))
}

function staticHandler(publicDir: string) {
  const mime: Record<string, string> = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json; charset=utf-8',
  }
  return async (request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse): Promise<void> => {
    if (request.method !== 'GET' && request.method !== 'HEAD') { response.writeHead(405, { allow: 'GET, HEAD' }); response.end(); return }
    if (!existsSync(publicDir)) { response.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' }); response.end('Run npm run build before npm start.'); return }
    let decoded: string
    try { decoded = decodeURIComponent(new URL(request.url || '/', 'http://localhost').pathname) }
    catch { response.writeHead(400); response.end(); return }
    const candidate = path.resolve(publicDir, `.${decoded}`)
    if (candidate !== publicDir && !candidate.startsWith(`${publicDir}${path.sep}`)) { response.writeHead(403); response.end(); return }
    let file = candidate
    try { if ((await stat(file)).isDirectory()) file = path.join(file, 'index.html') }
    catch { file = path.join(publicDir, 'index.html') }
    try {
      const info = await stat(file)
      if (!info.isFile()) throw new Error('not a file')
      response.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream', 'content-length': info.size, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' })
      if (request.method === 'HEAD') { response.end(); return }
      createReadStream(file).pipe(response)
    } catch { response.writeHead(404); response.end() }
  }
}

const soulProjectId='be2b6ab1-625f-4839-98a5-c84e44f294bc'
const textModel='gpt-6.1-sol'
const textMaxPromptBytes=8192

export function createForgeServer(config = loadServerConfig(), injectedPool?: Pool, testText?: {provider:WorkflowTextProvider;projectId:string|null;dispatchLimit?:number;timeoutMs?:number;image?:WorkflowImagePolicy;multiImageFixture?:boolean},testAdapter?:TokenBoxAdapter) {
  if(testAdapter&&(config.environment!=='test'||!injectedPool))throw new Error('Stub Adapter requires test environment and injected pool.')
  if(testText&&(config.environment!=='test'||!injectedPool))throw new Error('Stub Text requires test environment and injected pool.')
  const textEnabled=process.env.FORGE_WORKFLOW_TEXT_ENABLED==='true'
  const workerEnabled=process.env.FORGE_AGENT_RUNTIME_ENABLED!=='false'
  const liveText=textEnabled&&!testText&&config.environment!=='test'&&!injectedPool&&Boolean(config.databaseUrl)&&workerEnabled
  if(liveText){
    const provider=getTokenBoxConfig()
    if(!provider.llm.configured||!provider.baseUrl.startsWith('https://'))throw new Error('Workflow Text model configuration is invalid.')
  }
  const ownsPool = !injectedPool
  const pool: Pool | undefined = injectedPool || (config.databaseUrl ? createPostgresPool(config.databaseUrl) : undefined)
  const adapter=testAdapter??new TokenBoxAdapter(process.env, fetch, pool ? createRouteResolver(pool) : undefined)
  const imageEnabled=liveText&&process.env.FORGE_WORKFLOW_IMAGE_ENABLED==='true'
  const imageModel=imageEnabled?getTokenBoxConfig().image:null
  const testImage=testText?.image
  const imageLimit=Number(process.env.FORGE_WORKFLOW_IMAGE_PROJECT_DISPATCH_LIMIT??12)
  if(imageModel&&(!imageModel.configured||!Number.isSafeInteger(imageLimit)||imageLimit<1))throw new Error('Workflow Image model configuration is invalid.')
  const projectId=testText ? testText.projectId : process.env.FORGE_WORKFLOW_TEXT_ALL_PROJECTS==='true' ? null : soulProjectId
  const configuredLimit=process.env.FORGE_WORKFLOW_TEXT_PROJECT_DISPATCH_LIMIT
  const dispatchLimit=testText?.dispatchLimit??(configuredLimit===undefined||configuredLimit===''?null:Number(configuredLimit))
  const resolvedTextModel=liveText?(getTokenBoxConfig().llm.modelId||textModel):textModel
  const d2=textEnabled&&(liveText||testText)?createD2TextRuntime(testText?.provider??adapter,{
    projectId,model:resolvedTextModel,resolveModel:testText?undefined:()=>adapter.currentModel('llm'),dispatchLimit,
    maxPromptBytes:textMaxPromptBytes,maxOutputTokens:256,timeoutMs:testText?.timeoutMs??90000,
  },testText?'stub':'tokenbox',testImage??(imageModel?{model:imageModel.modelId,resolveModel:()=>adapter.currentModel('image'),dispatchLimit:imageLimit,referenceImages:true,
    resolutionSelection:supportsImageSizeSelection(imageModel.modelId, imageSizeSelectionModels()),
    supportsResolutionSelection:modelId=>supportsImageSizeSelection(modelId, imageSizeSelectionModels()),
    timeoutMs:imageRequestTimeout(),
    orderedReferences:process.env.FORGE_WORKFLOW_IMAGE_MULTI_REFERENCE_ENABLED==='true',
    generate:input=>adapter.image({...input,source:'workflow.image',invocationId:input.taskId})}:undefined)):undefined
  // T2: 启动时幂等导入默认 Provider（表为空才导入）并清理存量旧版短密钥预览；失败不阻断启动。
  // 运行期在路由表无可用路由时仍由 tokenbox-adapter 直接读 env，行为与改造前一致。
  if (ownsPool && pool && config.environment !== 'test') {
    void importDefaultProvidersFromEnv(pool)
      .then(() => remediateLegacyProviderKeyPreviews(pool))
      .catch(error => console.error(JSON.stringify({
        event: 'admin.provider.import.error', errorType: error instanceof Error ? error.name : 'UnknownError',
      })))
  }
  const derivativeProvider=ownsPool&&pool&&config.environment!=='test'?createStorageProviderFromEnvironment():null
  const productionBatchEnabled=process.env.FORGE_PRODUCTION_BATCH_ENABLED==='true'
  const identity=pool?new IdentityService(pool,config):undefined
  const integration=d2?{registry:d2.registry,projectId,model:resolvedTextModel,
    ...(testText?{}:{resolveModel:()=>adapter.currentModel('llm')}),
    imageModel:testImage?.model??imageModel?.modelId,
    ...(testText||!imageModel?{}:{resolveImageModel:()=>adapter.currentModel('image')}),
    maxPromptBytes:textMaxPromptBytes,dispatchLimits:{text:dispatchLimit,image:testImage?.dispatchLimit??(imageModel?imageLimit:null)},
    simulation:Boolean(testText),multiImageFixture:testText?.multiImageFixture}:undefined
  const workflowOptions=integration?{registry:integration.registry,d2ProjectId:integration.projectId,d2ImageModel:integration.imageModel,
    d2TextModel:integration.model,maxPromptBytes:integration.maxPromptBytes,dispatchLimits:integration.dispatchLimits,
    simulation:integration.simulation,multiImageFixture:integration.multiImageFixture}:undefined
  const api=createForgeApi(config,pool,undefined,integration,adapter,Boolean(testAdapter),derivativeProvider??undefined,productionBatchEnabled)
  const runtimeEnabled = Boolean(pool)&&workerEnabled&&(ownsPool||Boolean(productionBatchEnabled&&testAdapter&&config.environment==='test'))
  const runner = runtimeEnabled && pool&&identity ? new ServerAgentRunner(pool, identity,{provider:adapter,environment:config.environment}) : undefined
  if(productionBatchEnabled&&(!runtimeEnabled||!pool||!identity))throw new Error('Production Batch requires the server Agent worker and database.')
  const batchRuntime=pool&&identity?new WorkflowExecutionApi(pool,identity,workflowOptions):undefined
  const batchCoordinator=productionBatchEnabled&&pool&&identity&&batchRuntime?new ProductionBatchCoordinator(pool,batchRuntime,{productionEnabled:true,
    dispatchAgent:input=>new DirectorService(pool,identity).submit({projectId:input.scope.projectId,canvasId:input.canvasId,
      prompt:'执行当前选中的制作任务。',productionTask:{planId:input.scope.planId,taskId:input.scope.taskId,revision:input.scope.planRevision},
      productionBatch:{batchId:input.batchId,taskId:input.scope.taskId},actorId:input.actorId,session:input.session,key:input.key,requestId:input.requestId})}):undefined
  const batchLoop=batchCoordinator?startWorkerLoop(batchCoordinator,{intervalMs:400,onError:error=>console.error(JSON.stringify({event:'production.batch.worker.error',errorType:error instanceof Error?error.name:'UnknownError'}))}):undefined
  const workflowRunner = (runtimeEnabled||Boolean(d2&&testText)) && pool ? new WorkflowScheduler(pool,{executors:d2?.executors,concurrency:Number(process.env.FORGE_WORKFLOW_CONCURRENCY??4)}) : undefined
  const derivativeRunner=derivativeProvider&&pool?new MaterialDerivativeRunner(pool,derivativeProvider):undefined
  let workerTimer: ReturnType<typeof setTimeout> | undefined
  const pump = () => {
    if (!runner || runner.isStopped) return
    void runner.runOnce().catch(error => console.error(JSON.stringify({ event:'agent.worker.error', errorType:error instanceof Error?error.name:'UnknownError' }))).finally(() => {
      if(!runner.isStopped){workerTimer=setTimeout(pump, 500);workerTimer.unref()}
    })
  }
  const workflowLoop = workflowRunner ? startWorkerLoop(workflowRunner, { onError: error => console.error(JSON.stringify({ event: 'workflow.worker.error', errorType: error instanceof Error ? error.name : 'UnknownError' })) }) : undefined
  const derivativeLoop=derivativeRunner?startWorkerLoop(derivativeRunner,{onError:error=>console.error(JSON.stringify({event:'storage.derivative-worker.error',errorType:error instanceof Error?error.name:'UnknownError'}))}):undefined
  const projectDeletion = pool ? new MembershipService(pool) : undefined
  const deletionStorage = projectDeletion ? createStorageProviderFromEnvironment() : undefined
  let deletingProject: Promise<boolean> | undefined
  let deletionStopped = false
  const deletionLoop = projectDeletion ? startWorkerLoop({
    get isStopped() { return deletionStopped },
    runOnce() { return deletingProject = projectDeletion.processProjectDeletion(deletionStorage ?? undefined) },
    stop() { deletionStopped = true },
    async waitForIdle() { await deletingProject?.catch(() => false); deletionStorage?.close() },
  }, {intervalMs:2000, onError:error=>console.error(JSON.stringify({
    event:'project.deletion.worker-error', errorType:error instanceof Error?error.name:'UnknownError',
  }))}) : undefined
  const publicDir = path.join(root, 'dist')
  const serveStatic = staticHandler(publicDir)
  const server: Server = createServer(async (request, response) => {
    const pathname = new URL(request.url || '/', 'http://localhost').pathname
    try {
      if (await api.handle(request, response)) return
      if (config.apiOnly || pathname === '/api/ai' || pathname.startsWith('/api/ai/')) {
        const requestId = crypto.randomUUID()
        writeJsonError(response, 404, 'NOT_FOUND', 'Route not found.', requestId)
        return
      }
      await serveStatic(request, response)
    } catch (error) {
      const requestId = crypto.randomUUID()
      console.error(JSON.stringify({ event: 'http.request.error', requestId, errorType: error instanceof Error ? error.name : 'UnknownError' }))
      writeJsonError(response, 500, 'INTERNAL_ERROR', 'An unexpected server error occurred.', requestId)
    }
  })
  server.headersTimeout = 15_000
  server.requestTimeout = 30_000
  server.keepAliveTimeout = 5_000
  server.maxHeadersCount = 100
  if (runner) { workerTimer=setTimeout(pump, 500);workerTimer.unref() }
  let workerShutdown:Promise<unknown>=Promise.resolve()
  if (ownsPool||batchLoop||workflowLoop||derivativeLoop||deletionLoop) server.on('close', () => {
    if(workerTimer)clearTimeout(workerTimer)
    runner?.stop()
    workerShutdown=Promise.all([runner?.waitForIdle(),workflowLoop?.stop(),batchLoop?.stop(),derivativeLoop?.stop(),deletionLoop?.stop()]).then(()=>{derivativeProvider?.close?.();return ownsPool?pool?.end():undefined})
    void workerShutdown.catch(error=>console.error(JSON.stringify({event:'server.shutdown.worker-error',errorType:error instanceof Error?error.name:'UnknownError'})))
  })
  return Object.assign(server,{waitForWorkerShutdown:()=>workerShutdown})
}

export function startServer(): Server {
  loadLocalEnvironment()
  const config = loadServerConfig()
  const server = createForgeServer(config)
  server.listen(config.port, config.host, () => {
    console.info(JSON.stringify({ event: 'server.started', service: 'forge-ai', host: config.host, port: config.port, apiPrefix: '/api/v1', apiOnly: config.apiOnly }))
  })
  let closing = false
  const shutdown = (signal: NodeJS.Signals) => {
    if (closing) { server.closeAllConnections(); return }
    closing = true
    console.info(JSON.stringify({ event: 'server.shutdown', signal }))
    const forceTimer = setTimeout(() => server.closeAllConnections(), 10_000)
    forceTimer.unref()
    server.close(error => {
      clearTimeout(forceTimer)
      if (error) { console.error(JSON.stringify({ event: 'server.shutdown.error', errorType: error.name })); process.exitCode = 1 }
    })
    server.closeIdleConnections()
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
  return server
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { startServer() }
  catch (error) {
    console.error(JSON.stringify({ event: 'server.start.error', errorType: error instanceof Error ? error.name : 'UnknownError', message: 'Server configuration or startup failed.' }))
    process.exitCode = 1
  }
}

# HTTP 日志模板实施规格（历史阶段）

当前本地实施候选与验证边界见 [Item33 ADR](./16-item33-http-route-metadata.md)，下文保留首次规格记录，不作为当前完成状态。
基线：2026-11-29，fetch origin main 成功，HEAD 与 origin/main 均为 ac15aee。未改产品代码，package-lock.json 原有修改未触碰。
## 真实 HTTP 证据
通过 node --experimental-strip-types 导入真实 createApiHandler，createServer 监听 127.0.0.1 随机端口，fetch 请求并捕获 console.info；没有复制日志表达式。无 pool fixture 不连接数据库或调用模型。
```json
{"event":"http.request","requestId":"item32-fixture","method":"GET","route":"/api/v1/unknown/FIXTURE_PRIVATE_VALUE","status":404,"durationMs":3}
{"event":"http.request","requestId":"item32-fixture","method":"GET","route":"/api/v1/projects/FIXTURE_PROJECT_ID/assets/FIXTURE_ASSET_ID","status":503,"durationMs":4}
```
第一请求带 ?token=FIXTURE_SECRET，query 已剥离，但任意路径值进入日志；第二请求证明已知资源分派在 storage 未配置的 503 早退仍记录 ID。没有证明真实数据曾泄漏。
## 冻结合同
HTTP status/body/headers、权限、CSRF、事务提交/回滚、业务异常映射和 requestId 校验不变。http.request 保留 event/method/status/requestId/durationMs；合法来路 requestId 仍用于 envelope/header/log。项目 trace 所有后缀沿用 /api/v1/projects/:projectId/agent-traces，站点 trace 所有后缀沿用 /api/v1/auth/site-admin/agent-traces，不能因 error 或 feature gate 改为自由路径。
## 最小接口与阶段标签
采用可选窄回调 type RecordRoute = (template: string) => void，作为 business handler 每次 handle 调用的最后参数，并继续传给四个提取 handler；不放在 factory 上，避免并发请求串线。仅 HTTP 层闭包持有一个 route 字符串，初值 unmatched；logRequest 接收此值且完全不解析 request.url。回调只接收源码常量或已由原匹配条件证明的有限枚举分支，不接收 request/context/path/ID。仅返回字段不足以覆盖 throw 路径，因此采用回调。
router 的 CORS、OPTIONS、body limit/body JSON 解析在业务匹配前失败时分别写固定阶段 cors、preflight、body-limit、body-parse；business storage 缺失、decode、session、CSRF、read transaction 初始化失败分别写 business-storage、business-decode、business-auth、business-csrf、business-read-init。这是尚未到达匹配点的阶段诊断，不谎称 matched template 或 unmatched。进入实际 if 分支后立即先记录模板，再 await/read/write/validation，保证 404/422/503 等异常保留真实模板；普通路由漏匹配最终必须回 unmatched。已有 trace 分派点在其鉴权之前保留既有固定模板；不得保留其他未验证子路径。
## 分阶段续发任务
1. 先建 HTTP fixture 冻结响应与 trace 合同；router 与 business 的阶段标签及 callback 接线，遍历以下全部原匹配点，在分支第一条副作用前设置模板；scopedWorkflow 重写 tail 前保留原 canvas scoped 模板，不能把日志错记成 definitions。
2. 提取 handlers 同样使用回调；workspace recent、storage preview/download、production action 等有限枚举分别写常量，不能拼接未验证 tail。无参数路由写静态路径，所有资源段写 :projectId/:assetId/:versionId 等占位符。不要新增 classifier 或第二套路由表。
3. HTTP fixture 覆盖所有已知匹配族成功和错误、未知/畸形 decode、query/cookie/Authorization/body 注入、CORS/OPTIONS/413/JSON 早退，断言序列化日志不含 fixture 值或秘密，关联 requestId 保留；并发请求验证回调隔离。现有 resource/trace/output tests 冻结授权与事务；不得为了测试连接真实服务。
4. 在 CI Frozen resource HTTP behavior 步骤加入新脚本，同时保留 npm test 自动 glob；执行 typecheck/lint/build 和相关 handler/HTTP 回归，报告真实结果。协调者独立复审后再决定 PR。
## 当前匹配点清单
以下从当前源码逐行摘取路由谓词及多行续行，包含候选路由的内部条件；用于人工覆盖核对，不是运行时 classifier。成功与错误共享同一个分支设置点，throw/await 前记录。business 还在路由匹配前执行 storage/decode/auth/read-init（上述阶段标签）；最终 catch 映射错误并回滚。

### router.ts

```text
116: if (requestUrl.pathname !== '/api/v1' && !requestUrl.pathname.startsWith('/api/v1/')) return false
163: if (requestUrl.pathname === '/api/v1/health' || requestUrl.pathname === '/api/v1/system/info') {
167: } else if (requestUrl.pathname === '/api/v1/health') {
176: if (requestUrl.pathname === AUTH_PREFIX || requestUrl.pathname.startsWith(`${AUTH_PREFIX}/`)) {
198: if (pathname === siteTracePath || pathname.startsWith(siteTracePath + '/')) {
202: } else if (method === 'POST' && pathname === `${AUTH_PREFIX}/register`) {
208: } else if (method === 'POST' && pathname === `${AUTH_PREFIX}/login`) {
212: } else if (method === 'POST' && pathname === `${AUTH_PREFIX}/logout`) {
218: } else if (method === 'GET' && pathname === `${AUTH_PREFIX}/me`) {
223: } else if (method === 'GET' && pathname === `${AUTH_PREFIX}/site-admin`) {
240: } else if (method === 'GET' && pathname === `${AUTH_PREFIX}/sessions`) {
245: } else if (method === 'DELETE' && pathname.startsWith(`${AUTH_PREFIX}/sessions/`)) {
265: const rootProjectPath=/^\/api\/v1\/projects\/[^/]+$/.test(requestUrl.pathname)
266: const businessPath = isBusinessPath(requestUrl.pathname)&&(!rootProjectPath||['GET','PATCH'].includes(request.method||'GET'))
267: if (businessPath||requestUrl.pathname==='/api/v1/canvas-drafts'||requestUrl.pathname.startsWith('/api/v1/canvas-drafts/')) {
292: if (requestUrl.pathname === PROJECTS_PREFIX || requestUrl.pathname.startsWith(`${PROJECTS_PREFIX}/`) || requestUrl.pathname.startsWith('/api/v1/invitations/')) {
313: if(pathname===PROJECTS_PREFIX&&method==='GET')result={projects:await memberships.listProjects(actor)}
314: else if(pathname===`${PROJECTS_PREFIX}/default`&&method==='POST')result=await memberships.ensureDefaultProject(actor)
315: else if(pathname===PROJECTS_PREFIX&&method==='POST'){const key=request.headers['idempotency-key'];if(key!==undefined&&(typeof key!=='string'||key.length<8||key.length>160))throw new IdentityError('VALIDATION','A valid Idempotency-Key header is required.',422);result=await memberships.createProject(actor,body.name,typeof key==='string'?key:undefined);status=201}
316: else if(parts[2]==='projects'&&parts.length===4&&method==='DELETE'){result=await memberships.deleteProject(actor,parts[3]!,requestId);status=202}
317: else if(parts[2]==='projects'&&parts[4]==='members'&&parts.length===5&&method==='GET')result={members:await memberships.listMembers(actor,parts[3]!)}
318: else if(parts[2]==='projects'&&parts[4]==='members'&&parts[5]==='invitations'&&parts.length===6&&method==='GET')result={invitations:await memberships.listInvitations(actor,parts[3]!)}
319: else if(parts[2]==='projects'&&parts[4]==='members'&&parts[5]==='invitations'&&parts.length===6&&method==='POST'){result=await memberships.invite(actor,parts[3]!,body.email,body.role);status=201}
320: else if(parts[2]==='projects'&&parts[4]==='members'&&parts[5]==='invitations'&&parts.length===8&&parts[7]==='resend'&&method==='POST')result=await memberships.resend(actor,parts[3]!,parts[6]!)
321: else if(parts[2]==='projects'&&parts[4]==='members'&&parts[5]==='invitations'&&parts.length===7&&method==='DELETE')result=await memberships.revoke(actor,parts[3]!,parts[6]!)
322: else if(parts[2]==='projects'&&parts[4]==='members'&&parts[6]==='role'&&parts.length===7&&method==='PATCH')result={membership:await memberships.changeRole(actor,parts[3]!,parts[5]!,body.role)}
323: else if(parts[2]==='projects'&&parts[4]==='members'&&parts[5]==='me'&&parts.length===6&&method==='DELETE')result=await memberships.leave(actor,parts[3]!)
324: else if(parts[2]==='projects'&&parts[4]==='members'&&parts.length===6&&method==='DELETE')result=await memberships.remove(actor,parts[3]!,parts[5]!)
325: else if(parts[2]==='projects'&&parts[4]==='ownership'&&parts[5]==='transfer'&&parts.length===6&&method==='POST')result=await memberships.transfer(actor,parts[3]!,String(body.membershipId||''))
326: else if(parts[2]==='projects'&&parts[4]==='ownership'&&parts[5]==='history'&&parts.length===6&&method==='GET')result={transfers:await memberships.history(actor,parts[3]!)}
327: else if(parts[2]==='invitations'&&parts.length===4&&method==='POST'&&parts[3]==='accept'){result=await memberships.respond(actor,body.token,true)}
328: else if(parts[2]==='invitations'&&parts.length===4&&method==='POST'&&parts[3]==='decline')result=await memberships.respond(actor,body.token,false)
```

### business-router.ts

```text
122: const draftRoute=path==='/api/v1/canvas-drafts'||path.startsWith('/api/v1/canvas-drafts/')
123: if(!draftRoute&&!isBusinessPath(path))return null
131: const workspaceAssetsRoute=/^\/api\/v1\/library\/assets(?:\/recent)?$/.test(path)
133: if(!draftRoute&&!workspaceAssetsRoute&&!projectId)throw new BusinessApiError(404,'NOT_FOUND','Resource not found.')
143: if(draftRoute){
184: if(workspaceAssetsRoute){
221: if(route[0]==='agent-traces')return await handleProjectAgentTrace(
225: const scopedWorkflow=route[0]==='canvases'&&route[2]==='workflows'&&
226: (method==='POST'&&route.length===3||method==='PATCH'&&route.length===4)
234: if(tail[0]==='game-engines'&&tail[2]==='starter'&&tail.length===3&&method==='GET'){
247: else if(tail[0]==='production-plans'){
273: }else if(resource==='proposals'&&planId&&version&&tail.length===5&&method==='GET'&&tail[4]==='review'){
277: }else if(resource==='proposals'&&planId&&version&&tail.length===5&&method==='POST'&&proposals&&(tail[4]==='apply'||tail[4]==='reject')){
299: }else if(resource==='revisions'&&tail[4]==='batches'){
307: else if(method==='POST'&&workflowRuntime&&(productionBatchEnabled||workflowRuntime.fixtureEnabled())&&tail.length===6&&tail[5]==='prepare'){
310: }else if(method==='POST'&&workflowRuntime&&(productionBatchEnabled||workflowRuntime.fixtureEnabled())&&tail.length===7&&tail[6]==='control'){
314: }else if(resource==='revisions'&&tail[4]==='tasks'&&tail.length>=7){
357: }else if(operation==='runs'&&tail.length===11&&tail[8]==='outputs'&&tail[10]==='content'&&method==='GET'){
403: else if(tail[0]==='workflows'&&tail[1]==='output-cards'){
413: else if(cardId&&section==='draft'&&tail.length===7&&tail[4]==='items'&&tail[6]==='content'){
444: }else if(cardId&&section==='versions'&&(tail.length===5||tail.length===8&&tail[5]==='items'&&tail[7]==='content')){
457: }else if(method==='POST'&&cardId&&section==='versions'&&tail.length===8&&tail[5]==='items'&&tail[7]==='promote'){
520: else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail[3]==='outputs'&&method==='GET'&&tail.length===4){
527: else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail[3]==='outputs'&&tail[5]==='content'&&method==='GET'&&tail.length===6){
534: else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail[3]==='outputs'&&tail[5]==='promote'&&method==='GET'&&tail.length===6){
539: else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail[3]==='outputs'&&tail[5]==='promote'&&method==='POST'&&tail.length===6){
540: if(typeof body.name!=='string'||!body.name.trim()||body.name.length>160||typeof body.outputId!=='string'||body.outputId!==tail[4])throw new BusinessApiError(422,'VALIDATION','Output promotion input is invalid.')
559: else if(tail[0]==='context'&&tail.length===1&&method==='GET'){await read('project.read');result=(await svc.project(projectId)).context}
564: else if(tail[0]==='canvases'&&tail.length===1&&method==='GET'){await read('canvas.read');result={canvases:await svc.listCanvases(projectId)}}
565: else if(tail[0]==='canvases'&&tail.length===1&&method==='POST'){
576: else if(tail[0]==='canvases'&&tail.length===3&&tail[2]==='generations'&&method==='GET'){
585: else if(tail[0]==='canvases'&&tail.length===4&&tail[2]==='generations'&&method==='POST'){
614: else if(tail[0]==='canvases'&&tail.length===2&&method==='GET'){await read('canvas.read','canvases',tail[1]);result=await svc.canvas(projectId,tail[1]!)}
615: else if(tail[0]==='canvases'&&tail.length===4&&tail[2]==='workflow-binding-upgrades'&&tail[3]==='preview'&&method==='POST'){await read('canvas.read','canvases',tail[1]);if(Object.keys(body).some(k=>!['definitionId','sourceRevision','targetRevision','expectedCanvasRevision'].includes(k))||typeof body.definitionId!=='string'||![body.sourceRevision,body.targetRevision,body.expectedCanvasRevision].every(value=>Number.isSafeInteger(value)&&Number(value)>0))throw new BusinessApiError(422,'VALIDATION','Invalid upgrade preview.');result=await svc.previewCanvasBindingRevisionUpgrade(projectId,tail[1]!,body as never)}
616: else if(tail[0]==='canvases'&&tail.length===3&&tail[2]==='workflow-binding-upgrades'&&method==='POST'){if(Object.keys(body).some(k=>!['definitionId','sourceRevision','targetRevision','expectedCanvasRevision'].includes(k))||typeof body.definitionId!=='string'||![body.sourceRevision,body.targetRevision,body.expectedCanvasRevision].every(value=>Number.isSafeInteger(value)&&Number(value)>0))throw new BusinessApiError(422,'VALIDATION','Invalid binding upgrade commit.');result=await write('canvas.write','canvas-binding-upgrade',tail[1]!,service=>service.commitCanvasBindingRevisionUpgrade(projectId,tail[1]!,{...body,actorId:actor.userId,idempotencyKey:key!} as never))}
617: else if(tail[0]==='canvases'&&tail.length===3&&tail[2]==='workflow-placement'&&method==='POST'){
682: else if(tail[0]==='canvases'&&tail.length===3&&tail[2]==='workflow-bindings'&&method==='GET'){await read('canvas.read','canvases',tail[1]);result=await svc.listCanvasWorkflowBindings(projectId,tail[1]!,readRole)}
683: else if(tail[0]==='canvases'&&tail.length===4&&tail[2]==='workflow-bindings'&&method==='POST'){
703: else if(tail[0]==='canvases'&&tail.length===4&&tail[2]==='workflow-bindings'&&method==='DELETE'){
709: else if(tail[0]==='canvases'&&tail.length===5&&tail[2]==='objects'&&(tail[4]==='remove-background'||tail[4]==='text-to-image')&&method==='POST'){
824: else if(tail[0]==='canvases'&&tail.length===2&&method==='PATCH'){
843: if(object.id&&!(await authorization.authorizeCanvasObjectUpsert(client,projectId,tail[1]!,String(object.id))))throw new BusinessApiError(404,'NOT_FOUND','Canvas object not found in this project.')
861: if(typeof reference.objectId==='string'&&!await authorization.authorizeCanvasObjectUpsert(client,projectId,tail[1]!,reference.objectId))throw new BusinessApiError(404,'NOT_FOUND','Canvas reference not found in this project.')
864: for(const objectId of deletion)if(!(await authorization.authorizeCanvasObjectUpsert(client,projectId,tail[1]!,objectId)))throw new BusinessApiError(404,'NOT_FOUND','Canvas object not found in this project.')
873: else if(tail[0]==='assets'||tail[0]==='storage'){
882: else if(tail[0]==='agent-models'&&tail.length===1&&method==='GET'){
886: else if(tail[0]==='conversations'&&method==='GET'&&tail.length<=2){
902: else if(tail[0]==='conversations'&&tail.length===4&&['rerun','continue'].includes(tail[2]!)&&method==='POST'){
912: else if(tail[0]==='conversations'&&tail.length===2&&(method==='PATCH'||method==='DELETE')){
922: else if(tail[0]==='conversations'&&tail[2]==='context-proposals'&&tail.length===4&&method==='POST'){
969: else if(tail[0]==='conversations'&&method==='POST'&&(tail.length===1||tail.length===3&&tail[2]==='messages')){
977: else if(tail[0]==='tasks'&&tail.length===1&&method==='GET'){await read('agent.read');result={tasks:relatedProjection(await svc.listTasks(projectId),readRole)}}
978: else if(tail[0]==='tasks'&&tail.length===2&&method==='GET'){
987: else if(tail[0]==='tasks'&&tail.length===3&&tail[2]==='invocations'&&method==='GET'){await read('agent.read','tasks',tail[1]);result={invocations:relatedProjection(await svc.invocations(projectId,tail[1]!),readRole)}}
988: else if(tail[0]==='tasks'&&tail.length===1&&method==='POST'){if(!agentRuntime)throw new BusinessApiError(503,'AGENT_RUNTIME_UNAVAILABLE','Agent runtime is unavailable.',true);result=await agentRuntime.createTask({projectId,actorId:actor.userId,session,intent:body.intent,assetVersionIds:body.assetVersionIds,idempotencyKey:key!,requestId});status=201}
989: else if(tail[0]==='tasks'&&tail.length===3&&tail[2]==='plan'&&method==='POST'){if(!agentRuntime)throw new BusinessApiError(503,'AGENT_RUNTIME_UNAVAILABLE','Agent runtime is unavailable.',true);result=await agentRuntime.plan({projectId,taskId:tail[1]!,actorId:actor.userId,session,runtimeMode:body.runtimeMode??'tokenbox',idempotencyKey:key!,requestId});status=201}
990: else if(tail[0]==='tasks'&&tail.length===3&&['revise','validate'].includes(tail[2]!)&&method==='POST'){
995: else if(tail[0]==='tasks'&&tail.length===3&&tail[2]==='confirm'&&method==='POST'){if(!agentRuntime)throw new BusinessApiError(503,'AGENT_RUNTIME_UNAVAILABLE','Agent runtime is unavailable.',true);result=await agentRuntime.confirmAndQueue({projectId,taskId:tail[1]!,actorId:actor.userId,session,expectedRevision:body.expectedRevision,idempotencyKey:key!,requestId});status=202}
996: else if(tail[0]==='runs'&&tail.length===2&&method==='GET'){await read('agent.read','task_runs',tail[1]);result=relatedProjection(await svc.run(projectId,tail[1]!),readRole)}
997: else if(tail[0]==='runs'&&tail.length===3&&tail[2]==='control'&&method==='POST'){
1000: const found=await client.query<{id:string}>('SELECT id FROM server_agent_jobs WHERE project_id=$1 AND task_run_id=$2',[projectId,tail[1]!]);if(!found.rowCount)throw new BusinessApiError(404,'NOT_FOUND','Agent execution not found.')
1004: else if(tail[0]==='workflows'&&tail[1]==='node-manifests'&&tail.length===2&&method==='GET'){
1014: else if(tail[0]==='workflows'&&tail[1]==='catalog'&&tail.length===2&&method==='GET'){
1018: else if(tail[0]==='workflows'&&tail[1]==='definitions'&&tail.length===4&&method==='GET'&&['revisions','canvas-locations'].includes(tail[3]!)){
1021: if(tail[3]==='revisions')result=await listManagedRevisions(authorizationDb,projectId,tail[2]!,query)
1027: else if(tail[0]==='workflows'&&tail[1]==='definitions'&&tail.length===4&&method==='POST'&&['copy','archive'].includes(tail[3]!)){
1061: else if(tail[0]==='workflows'&&tail[1]==='definitions'&&tail.length===2&&method==='GET'){await read('workflow.read');result={definitions:(await svc.listWorkflowDefinitions(projectId)).map(value=>definitionProjection(value,readRole))}}
1062: else if(tail[0]==='workflows'&&tail[1]==='definitions'&&tail.length===3&&method==='GET'){
1069: else if(tail[0]==='workflows'&&tail[1]==='definitions'&&tail.length===2&&method==='POST'){
1090: else if(tail[0]==='workflows'&&tail[1]==='definitions'&&tail.length===3&&method==='PATCH'){
1131: else if(tail[0]==='workflows'&&tail[1]==='text-runs'&&tail.length===2&&method==='GET'){
1141: else if(tail[0]==='workflows'&&tail[1]==='text-runs'&&tail.length===2&&method==='POST'){
1168: else if(tail[0]==='workflows'&&tail[1]==='execution-capabilities'&&tail.length===2&&method==='GET'){if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow Runtime is unavailable.',true);result=await workflowRuntime.capabilities(projectId,actor.userId)}
1169: else if(tail[0]==='canvases'&&tail[2]==='workflow-input-options'&&tail.length===3&&method==='GET'){
1175: else if(tail[0]==='canvases'&&tail[2]==='workflow-authoring'&&tail[3]==='text'&&tail.length===4&&method==='GET'){
1180: else if(tail[0]==='canvases'&&tail[2]==='workflow-authoring'&&tail[3]==='text'&&tail.length===4&&method==='POST'){
1190: else if(tail[0]==='canvases'&&tail[2]==='workflow-authoring'&&tail.length===3&&method==='GET'){
1198: else if(tail[0]==='canvases'&&tail[2]==='workflow-authoring'&&tail.length===3&&method==='POST'){
1207: else if(tail[0]==='canvases'&&tail[2]==='workflow-outputs'){
1215: else if(tail[0]==='canvases'&&tail[2]==='workflow-executions'&&tail[4]==='projection'&&tail.length===5&&method==='GET'){
1220: else if(tail[0]==='canvases'&&tail[2]==='workflow-executions'&&tail[4]==='projection'&&tail.length===5&&method==='POST'){
1227: else if(tail[0]==='canvases'&&tail[2]==='workflow-executions'&&(tail.length===3||tail.length===4&&tail[3]==='preflight')&&method==='POST'){
1231: if(tail[3]==='preflight')result=await workflowRuntime.preflight(projectId,actor.userId,command,canvas)
1234: else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail.length===2&&method==='GET'){if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow execution API is unavailable.',true);result=await workflowRuntime.list(projectId,actor.userId,new URL(request.url||path,'http://localhost').searchParams)}
1235: else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail.length===3&&tail[2]==='preflight'&&method==='POST'){
1239: else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail.length===2&&method==='POST'){if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow execution API is unavailable.',true);const created=await workflowRuntime.create(projectId,actor.userId,session,key!,body,requestId);result={executionId:created.result.execution.id,jobId:created.result.job.id,taskRunId:created.result.execution.taskRunId,workflowId:created.result.execution.workflowDefinitionId,definitionRevision:created.result.execution.workflowRevision,status:created.result.execution.status,revision:1,selectedNodeIds:created.result.execution.nodeRuns.map(node=>node.nodeId),createdAt:created.result.execution.createdAt,pollUrl:`/api/v1/projects/${projectId}/workflows/executions/${created.result.execution.id}`,replayed:created.result.replayed};status=created.status}
1240: else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail.length===3&&method==='GET'){if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow execution API is unavailable.',true);result=await workflowRuntime.detail(projectId,tail[2]!,actor.userId)}
1241: else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail.length===4&&tail[3]==='nodes'&&method==='GET'){if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow execution API is unavailable.',true);result=await workflowRuntime.nodes(projectId,tail[2]!,actor.userId,new URL(request.url||path,'http://localhost').searchParams)}
1242: else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail.length===4&&tail[3]==='logs'&&method==='GET'){if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow execution API is unavailable.',true);result=await workflowRuntime.events(projectId,tail[2]!,actor.userId,new URL(request.url||path,'http://localhost').searchParams)}
1243: else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail.length===4&&tail[3]==='cancel'&&method==='POST'){if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow execution API is unavailable.',true);if(Object.keys(body).some(name=>name!=='expectedRevision')||!Object.hasOwn(body,'expectedRevision'))throw new BusinessApiError(400,'INVALID_REQUEST','Cancel request only accepts expectedRevision.');result=await workflowRuntime.cancel(projectId,tail[2]!,actor.userId,session,body.expectedRevision,requestId);status=result&&typeof result==='object'&&'cancelRequested'in result&&(result as {cancelRequested:boolean}).cancelRequested?202:200}
1244: else if(tail[0]==='workflows'&&tail[1]==='executions'&&tail.length===4&&tail[3]==='retry'&&method==='POST'){if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow execution API is unavailable.',true);if(Object.keys(body).some(name=>!['expectedRevision','reuseSuccessfulOutputs'].includes(name))||!Object.hasOwn(body,'expectedRevision')||typeof body.reuseSuccessfulOutputs!=='boolean')throw new BusinessApiError(400,'INVALID_REQUEST','Retry request is invalid.');result=await workflowRuntime.retry(projectId,tail[2]!,actor.userId,body.expectedRevision)}
1245: else if(tail[0]==='reviews'&&tail.length===1&&method==='GET'){await read('review.read');result={reviews:await svc.listReviews(projectId)}}
1246: else if(tail[0]==='reviews'&&tail.length===2&&method==='GET'){await read('review.read','reviews',tail[1]);result=await svc.review(projectId,tail[1]!)}
1247: else if(tail[0]==='reviews'&&tail.length===3&&tail[2]==='decision'&&method==='POST')return unavailable('review.decide','review-decision')
1248: else if(tail[0]==='reviews'&&method==='POST')return unavailable('review.create','review')
1249: else if(tail[0]==='exports'&&tail.length===1&&method==='GET'){await read('export.read');result={exports:await svc.listExports(projectId)}}
1250: else if(tail[0]==='exports'&&tail.length===1&&method==='POST'){
1261: else if(tail[0]==='exports'&&tail.length===2&&method==='GET'){await read('export.read','exports',tail[1]);result=await svc.export(projectId,tail[1]!)}
1262: else if(tail[0]==='exports'&&tail.length===3&&tail[2]==='download'&&method==='GET'){
1280: else if(tail[0]==='exports'&&tail.length===3&&tail[2]==='generate'&&method==='POST'){
1283: if(!await authorization.authorizeResource(client,projectId,'exports',tail[1]!))throw new BusinessApiError(404,'NOT_FOUND','Export not found in this project.')
1289: if(method!=='GET'&&tail[0]==='workflows'&&tail[1]==='definitions'){
```

### resource-handler.ts

```text
67: if(tail[0]==='assets'&&tail[1]==='summary'&&tail.length===2&&method==='GET'){
71: else if(tail[0]==='assets'&&tail.length===1&&method==='GET'){
77: else if(tail[0]==='assets'&&tail.length===1&&method==='POST'){
106: else if(tail[0]==='assets'&&tail.length===2&&method==='GET'){await read('asset.read','assets',tail[1]);result=await svc.asset(projectId,tail[1]!)}
107: else if(tail[0]==='assets'&&tail[2]==='versions'&&method==='POST'&&(tail.length===3||tail.length===4&&tail[3]==='material-set')){
134: else if(tail[0]==='assets'&&tail.length===3&&tail[2]==='versions'&&method==='GET'){await read('asset.read','assets',tail[1]);result={versions:(await svc.asset(projectId,tail[1]!)).versions}}
135: else if(tail[0]==='assets'&&tail.length===5&&tail[2]==='versions'&&tail[4]==='select'&&method==='POST'){
146: if(!group||preview.output_asset_id!==tail[1]||!candidate||typeof candidate.direction_material_id!=='string')throw new BusinessApiError(404,'NOT_FOUND','Candidate version is unavailable for this Canvas direction.')
169: else if(tail[0]==='assets'&&tail.length===3&&tail[2]==='history'&&method==='GET'){await read('asset.read','assets',tail[1]);result={asset:(await svc.asset(projectId,tail[1]!)).asset,versions:(await svc.asset(projectId,tail[1]!)).versions}}
170: else if(tail[0]==='assets'&&tail.length===4&&tail[2]==='versions'&&method==='GET'){await read('asset.read','assets',tail[1]);if(!await authorizeResource(readClient!,'asset_versions',tail[3]!,tail[1]!))throw new BusinessApiError(404,'NOT_FOUND','AssetVersion not found in this project.');result={version:await svc.assetVersion(projectId,tail[1]!,tail[3]!)} }
171: else if(tail[0]==='assets'&&tail.length===2&&method==='PATCH')result=await write('asset.write','asset',tail[1]!,service=>service.updateAssetMetadata(projectId,tail[1]!,Number(body.expectedRevision),body))
172: else if(tail[0]==='assets'&&tail.length===2&&method==='DELETE')result=await write('asset.delete','asset',tail[1]!,service=>service.setAssetDeleted(projectId,tail[1]!,Number(body.expectedRevision),true))
173: else if(tail[0]==='assets'&&tail.length===3&&tail[2]==='restore'&&method==='POST')result=await write('asset.write','asset',tail[1]!,service=>service.setAssetDeleted(projectId,tail[1]!,Number(body.expectedRevision),false))
174: else if(tail[0]==='assets'&&tail.length===5&&tail[2]==='versions'&&tail[4]==='materials'&&method==='GET'){
175: await read('asset.read','assets',tail[1]);if(!await authorizeResource(readClient!,'asset_versions',tail[3]!,tail[1]!))throw new BusinessApiError(404,'NOT_FOUND','AssetVersion not found in this project.')
178: else if(tail[0]==='assets'&&tail.length===5&&tail[2]==='versions'&&tail[4]==='materials'&&method==='POST'){
180: if(!await authorizeResource(client,'assets',tail[1]!)||!await authorizeResource(client,'asset_versions',tail[3]!,tail[1]!))throw new BusinessApiError(404,'NOT_FOUND','AssetVersion not found in this project.')
184: else if(tail[0]==='storage'&&tail[1]==='uploads'&&tail.length===2&&method==='POST'){
188: else if(tail[0]==='storage'&&tail[1]==='uploads'&&tail.length===2&&method==='GET'){
191: else if(tail[0]==='storage'&&tail[1]==='uploads'&&tail.length===4&&tail[3]==='retry'&&method==='POST'){
194: else if(tail[0]==='storage'&&tail[1]==='uploads'&&tail.length===4&&tail[3]==='complete'&&method==='POST'){
215: else if(tail[0]==='storage'&&tail[1]==='uploads'&&tail.length===3&&method==='DELETE'){
221: else if(tail[0]==='storage'&&tail[1]==='uploads'&&tail.length===4&&tail[3]==='cleanup'&&method==='POST'){
227: else if(tail[0]==='storage'&&tail[1]==='materials'&&tail.length===2&&method==='GET'){
233: else if(tail[0]==='storage'&&tail[1]==='materials'&&tail.length===3&&method==='GET'){
236: else if(tail[0]==='storage'&&tail[1]==='materials'&&tail.length===4&&['download','preview'].includes(tail[3]!)&&method==='GET'){
239: if(tail[3]==='preview'&&requested!==null){
247: else if(tail[0]==='storage'&&tail[1]==='materials'&&tail.length===3&&method==='DELETE'){
```

### canvas-output-handler.ts

```text
```

### project-agent-trace.ts

```text
23: if(route.length===2&&route[1]==='access'){
29: }else if(route.length===3&&(route[1]==='runs'||route[1]==='tasks')){
```

### site-agent-trace.ts

```text
```

## 交付边界

本次按协调者允许的分阶段选项交付匹配清单与接口规格；尚未实施修复、测试或 CI 接线，未运行 typecheck/lint/build，不能视作漏洞已关闭。全覆盖涉及六个 HTTP 文件及大量真实分支，续发时应逐分支核对而不是用 unmatched 隐藏已匹配诊断。

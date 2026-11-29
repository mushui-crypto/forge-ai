# Item33 ADR：HTTP request 日志的路由 metadata

状态：PR候选，等待协调者独立复审；未发布。实施初始基线 ac15aee，提交前已合入 origin/main 95ebea2（CORS收敛）；原有 package-lock.json 修改未触碰。

## 问题与实证

原 logRequest 除 trace 特例外直接记录 pathname。真实 createApiHandler + 本机随机端口 HTTP fixture 产生未知路径404与已知资源storage503日志，分别包含 FIXTURE_PRIVATE_VALUE、FIXTURE_PROJECT_ID/FIXTURE_ASSET_ID；query 已剥离。历史实证与匹配点摘录见15号规格，不能推断真实用户数据曾泄漏。

## 决定

request-route.ts 只导出 RecordRequestRoute 类型；handleApi 每请求持有 route 闭包，初值 unmatched，business 的每次 handle 接收窄回调并传递到提取 handlers。日志 sink 只消费 metadata，不再读取 URL；没有第二套路由 classifier、通用 logger、关键词 redactor 或大 context。

模板由原 if 匹配分支提供，执行原验证、授权、read/write、receipt 查询之前先设置；常量和已由原谓词限制的有限枚举以常量分支表示，资源 ID 使用占位符。scopedWorkflow 保留 canvas scoped 原始模板，不因内部 tail 转成 definitions 误记。project trace 和 site trace 维持历史家族模板，包括鉴权/配置早退，避免回落自由路径。callback 仅请求局部，factory 没有共享 route 状态。

未到达具体匹配点时，固定阶段标签用于 CORS、preflight、body limit/parse、business storage/decode/auth/CSRF/read-init/route-setup，以及 production-plan-match/batch-parse/task-parse/results-match、output-card-match、resource-match、canvas-output-match/runtime、canvas-draft-validate 和 auth/membership 准备阶段。这些标签保留原有执行与拒绝顺序，不能声称当时已完成端点匹配；最终未知分支记 unmatched。实际匹配的业务成功和错误保留其模板，所有中间 pending 标签已移除。

保留 event、method、status、requestId、durationMs，合法请求关联ID照旧进入响应header/envelope/log；不改 HTTP 状态、body、权限、CSRF、事务和安全审计、业务日志保留策略。未修改 UI、模型、数据结构、存储或锁文件。

## 验证与边界

request-route-metadata.test.mjs 使用真实 HTTP 捕获并发 health200/unknown404/资源storage503/CORS403/trace503/畸形decode503。隔离 fake pool 和 identity/service prototype fixtures 进一步覆盖已认证资源成功、auth me200/401、站点管理员403、login409、sessions503、production proposal review404、output-card404和asset授权拒绝404；注入 path/query/cookie/Authorization fixture 值不进入 request 日志。没有真实身份、数据库、凭据或模型调用。测试这些代表路径不等于穷举每个生产端点。

源码守卫检查 callback 只接受源码常量或有限常量条件（trace常量例外），所有 business 主 tail 分派先声明 metadata；sink 不得重读 URL，禁止 pending 标签。resource 边界守卫仅新增 type-only metadata import，继续拒绝依赖 monolith、重复事务与鉴权owner。CI 的 Frozen resource HTTP behavior 步骤加入专属测试；现有 npm test glob 同时自动包含。

原resource差分797组、project trace差分1080组、Canvas Output原合同回归继续验证状态/数据和查询/事务/审计顺序；最终本地命令与结果由本轮worker回报记录。本地记录不代表远程CI结果，未使用真实PostgreSQL/RustFS做本轮测试。独立复审应关注新增/调整路由时同时维护该分支模板和fixture，guard不能替代代码审阅。

## 阶段历史

15-item32-http-route-log-spec.md 是历史规格，第一阶段曾仅迁移提取handlers并保留pending；该中间状态从未提交。本文件记录完成inline迁移后的本地候选，替代原16-stage1临时报告；后续如经复审提交或上线，应追加准确状态与CI证据。

## 本地验证记录

2026-11-29：专属metadata、resource handler及边界、project trace、canvas output共15 tests通过（797组resource、1080组trace原合同差分）；补充资源summary真实HTTP成功fixture后专属5 tests再次通过。npm run typecheck、npm run lint（301 scripts syntax）、npm run build（2118 modules）、git diff --check均通过。PR与精确head的远程CI终态由worker单独报告，交协调者独立复审。

提交前基于95ebea2复验：加入storage-cors-contract后17 tests全通过；typecheck、lint（302 scripts）、build、diff-check全通过。原lockfile SHA-256 c3633f57624fab3c9f845915f1748ec5fe7589f1a02631160ae103426aba3b2f 保持一致，未纳入本批提交。

独立复审P2修正：membership在storage已配置后的原JSON解析位置设置body-parse，消除畸形JSON400/错误Content-Type415误记membership-storage。新增真实HTTP负向fixture（畸形JSON、非对象JSON、错误Content-Type），同时断言authenticate未被调用，证明原解析优先级与响应保持；不移动storage检查或鉴权。

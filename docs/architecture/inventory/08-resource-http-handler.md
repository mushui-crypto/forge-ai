# ADR / 进度：Asset、Material、Upload HTTP 职责

日期：2026-11-29。基线：`17c878a06546286649ba58eb4164f249522344b3`。方案 A 已获本批实施授权；本记录不是 API、状态机或数据迁移提案。

## 决定与删除闭环

`server/src/api/resource-handler.ts` 独立拥有 Asset / Material / Upload 的 HTTP dispatch、输入映射、响应形状及对象存储生命周期编排，包含 14 个 Asset 与 10 个 Storage 顶层分支、workspace library 两条入口和 `pageLimit` / `pageCursor` / `assetQuery`。中央 `business-router.ts` 删除全部旧分支、library 实现和三 helper；没有重复 fallback 或隐藏旧 handler。命中结果显式为 `{matched:true,status,data}`，未匹配为 `{matched:false}`，合法 undefined 不被当成路由缺失。

中央 router 保留 session、CSRF、幂等 key、项目授权策略、read 同连接事务、write session/membership 锁、事务、成功及拒绝 audit、finishRead 与错误包装。子 handler 使用原 read/write 闭包、已绑定的只读 service 和 read client；额外能力仅为项目作用域资源校验、方向选版的 canvas 写授权、获取现有 storage service 及对象 delete。handler 没有 pool、identity、config 或 registry；没有另造事务、安全中间件或全域 command context。

`BusinessApiError` 唯一定义迁到无 import 的 `api/business-error.ts`，HTTP `router.ts` 改用该叶子，`business-router.ts` 保留旧公开导出且与叶子严格同一构造器；新 handler 不反向导入 monolith。factory 的位置参数、公开 `isBusinessPath` 与 test injection 限制未变。storage 装配、`storageRequired`、域外 hash 使用仍由中央保留。没有移动领域 service/repository、前端、Local adapter、schema 或凭据。

Deletion Test：删除子 handler 会使资源域显式缺失；其余域仍由中央原分支装配。新资源 handler 没有回调旧资源分支的能力；旧实现仅作为固定测试数据保存在 `scripts/fixtures/resource-router-17c878a.ts.txt`，不被产品装配导入。拒绝全域 registry / 万能 context / 每资源复制事务方案，因为它们不能删除任何中央安全 owner，却新增安全顺序和连接借用风险。回滚以整批 revert 恢复原装配，不迁移数据、不重放对象操作。

## 冻结路由矩阵

以下均为 `/api/v1/projects/:projectId/` 后缀，段数指后缀段数。每行一个顶层分支；preview/download 和 append/material-set 保持原合并条件。

| 方法 | 后缀 | 段数 |
| --- | --- | --- |
| GET | assets/summary | 2 |
| GET | assets | 1 |
| POST | assets | 1 |
| GET | assets/:assetId | 2 |
| POST | assets/:assetId/versions 或 /versions/material-set | 3 或 4 |
| GET | assets/:assetId/versions | 3 |
| POST | assets/:assetId/versions/:versionId/select | 5 |
| GET | assets/:assetId/history | 3 |
| GET | assets/:assetId/versions/:versionId | 4 |
| PATCH | assets/:assetId | 2 |
| DELETE | assets/:assetId | 2 |
| POST | assets/:assetId/restore | 3 |
| GET | assets/:assetId/versions/:versionId/materials | 5 |
| POST | assets/:assetId/versions/:versionId/materials | 5 |
| POST | storage/uploads | 2 |
| GET | storage/uploads | 2 |
| POST | storage/uploads/:id/retry | 4 |
| POST | storage/uploads/:id/complete | 4 |
| DELETE | storage/uploads/:id | 3 |
| POST | storage/uploads/:id/cleanup | 4 |
| GET | storage/materials | 2 |
| GET | storage/materials/:id | 3 |
| GET | storage/materials/:id/download 或 /preview | 4 |
| DELETE | storage/materials/:id | 3 |

workspace `/api/v1/library/assets` 与 `/recent` 仍在项目授权前使用独立入口；非 GET 保留先通过 session、CSRF（适用时）、非 GET 幂等 key，再抛原 404 的顺序。unsupported 方法、多余段、重复斜杠、percent 解码异常、未知资源和域外 fallthrough 均与旧 handler 差分。Asset detail 的宽泛两段 GET 条件也保留，未顺手收紧路径。

分页按 cursor → limit → q 的原求值顺序，默认 limit 50、上限 50、q trim/120 字符不变。assets 的 `paged` 只判断参数存在；无 limit/cursor 时提供 assets 别名，显式分页无别名；materials 在无 limit/cursor 时提供 materials 别名，library recent 固定 4 项且忽略分页参数。所有原 items/游标字段保留。

upload complete 首次 beginComplete 写事务提交后，再在独立 write 中 verifyAndPromote / finishComplete，成功后删除 staging 并 write finishCleanup；首次 201，existing 重放 200。422/404 验证失败才尝试对象清理及 cancel；清理/cancel 失败保留原验证错误。完成后的 cleanup 失败保留成功 metadata。cancel/cleanup 的对象删除次序及分阶段 write 保持。Material 删除先 beginDelete，再删原图及衍生物并 finishDelete；失败尝试 failDelete，仍返回 retryable `503 DELETE_PENDING`。没有增加自动重试、重放或补偿步骤。

方向选版在同一次原 write 中读取 canvas、校验候选/Material、选择 AssetVersion 并 applyCanvas，后一步冲突回滚整个写入；原 revision、material-set、receipt hash、错误校验顺序不变。

## 真实调用方与边界

全量检索 `src` / `server` / `scripts` 的 factory/error/path 引用：生产装配为 `index → app → api/router → business-router → resource-handler`；直接 factory 消费者为 `p09-b03-execution-api`、`workflow-outputs-transaction`（新增测试除外）。HTTP 错误的真实消费者 `api/router` 已迁移，无其他生产 BusinessApiError 导入。有限动态 import/URL 亦检查，没有运行时按名字加载本资源 handler 的旧消费者。

前端现有消费者继续原路径：`ServerModeWorkspace` 的 library/assets、分页、元数据、版本/material-set、上传/下载及方向选版；`canvas-resources` 的列表和固定版本；`project-material-upload` 的 create/PUT/complete/412；`workflow-input-image` 的上传→Asset→失效缓存；`material-preview` 的 preview variant。没有改变这些调用方或凭据边界。

## 证据与限制

- `resource-handler.test.mjs` 从 SHA-256 固定的完整旧 router bytes 加载真实 factory，不从新实现生成期望值；797 对请求比较响应和 query/连接/事务/audit/领域及 storage 调用序列。使用受控 pool/service 观察点冻结成功、鉴权、畸形路径、分页、幂等回放/冲突、验证顺序、undefined、缺 storage、上传多阶段及对象失败。它不是真实数据库测试。
- `resource-read-transaction.test.mjs` 使用独立数据库和 max=1 真实 PG pool，对四种角色、16 类 GET 比较真实旧/新 SQL、事务和拒绝 audit 序列，断言持有 read client 时没有第二次借池。现有 Workflow Output max=1 验收同时保留。
- `resource-handler-boundary.test.mjs` 针对这两个具体文件检查 24 分支归属、旧 helper 删除、唯一 dispatch、类型导入、无反向 monolith import 及无复制安全/事务 owner；复用既有精确 import guard，不扩建通用分析器。
- 本地 PostgreSQL/RustFS HTTP、资产/存储/业务、Workflow 单连接事务、衍生物与引用集成：15 passed / 0 failed / 0 skipped；新资源真实单连接差分：1 passed / 0 failed / 0 skipped。
- 新 `resource-upload-selection-browser.test.mjs`：2 passed / 0 failed / 0 skipped。真实 Chrome + API + 独立 PG + RustFS；调用生产 upload client 验证 PUT 412、完成重放、私有预览解码，并经 UI 采用方向候选后核对 AssetVersion、目标方向及另外七方向的数据库引用。另一个故障子项在真实 Asset 写入后使 Canvas 持久化抛错，旧/新 handler 均验证事务内已看到选版，再核对事务外 Asset/Canvas 原文及成功 audit 全部回滚；只在 test mock 注入失败，不修改产品实现。fixture 自动删除自身对象/bucket/database。现有 startup 与 direct-asset-skill Chrome（1440/390）亦通过；它们使用 HTTP fixture，不能冒充真实后端。
- 真实 PR-03 Chrome 在前述集成中已运行：资源库缩略图、原图、Canvas picker，含私有对象字节/解码指标。
- 历史 `p085-assets-read-browser.mjs` 在“load more despite empty filtered material page”失败；`p085-e-browser.mjs` 在旧“server login screen”选择器失败。分别在固定旧 handler 上同样复现，均为已知基线失败，未改产品旧行为或把失败记成 skip。当前上传/方向选版由新 fixture 验证。
- 定向合同、精确 import guard、P09 Execution API 及资源真实读事务组合：61 passed / 0 failed / 0 skipped；最终增加缺 storage 的差分后 5 个资源合同/guard 再验通过。direct-asset-skill：14 passed / 0 failed / 0 skipped，fixture 自建独立数据库，Worker/provider 使用受控适配器。首次误给该 fixture 业务数据库 URL，11 项触发其固定 admin 数据库前置断言；按其真实契约使用隔离测试集群 admin URL 后通过，未更改测试或业务断言。
- 源码逐行核对：中立错误和三 helper bytes 相同，中央 pgError/idempotency/storageRequired/read/write owner 原文相同；24 分支正文只替换能力调用、等价 SHA-256 表达式与缩进。
- typecheck、lint（288 个 MJS 语法检查）、build 已通过；最终结果及 PR CI 在交付记录补充。真实 max=1 PG 验收观察到旧 service 在同一 client 上排队查询的 pg@9 弃用提示，旧/新一致且未新增借池；不在本批改写查询调度。全量 npm test、PP Linux decoder/cgroup 和真实模型供应商未运行，不在本内部 HTTP 提取验收范围。

原始日志在本机 `/tmp/item22-*.log`，不包含连接凭据。PR CI 新增冻结合同/ownership guard、PG/RustFS 资源 HTTP/衍生物/真实单连接与当前 Chrome 选版入口。交付时冻结 head 给独立复审，不合并、不部署。

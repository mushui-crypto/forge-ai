# P09-C01-G01｜Workflow Definition Read Projection Guard

日期：2026-11-12。范围：G01，等待产品验收；未实施 C01 Binding。

## 1. 冲突与决策依据

原 Definition 列表只检查 `workflow.read`，随后直接返回 Repository payload。该权限允许 Admin/Viewer 读取，但 payload 包含节点参数。TaskRun 的 `planSnapshot.workflowSelection`、Task 的上下文、Invocation payload 也能形成旁路。

ADR P09-04 引用 `server-api-gap.md` R1-04：Owner/Editor 可读敏感业务详情；Admin/Viewer 仅摘要；Admin 不继承 EDIT。ADR P09-05 要求服务端投影且历史快照不变。本次实现这些既有决策，未修改 ADR。

## 2. 敏感读取路径清单

所有路径均在 `/api/v1/projects/:projectId` 下，先 Session Authentication 和项目/资源归属校验。

| 路径 | G01 处理 |
| --- | --- |
| GET `/workflows/definitions` | 逐项统一 Definition projection；保留 `{definitions}` envelope |
| GET `/workflows/definitions/:id` | 新增正式详情读取；同一 projection |
| GET `/workflows/definitions/:id?revision=N` | 新增固定历史 revision 读取，正安全整数校验；相同项目/角色限制 |
| POST/PATCH Definition 的响应和创建收据重放 | 事务后投影；重放仍先校验写权限，原始收据留在内部 |
| GET `/workflows/executions` | 保留既有白名单摘要与项目绑定游标 |
| GET `/workflows/executions/:id` | Admin/Viewer 无 Definition/Context；Owner/Editor Definition 使用统一 detail projection，Context 递归去凭据 |
| GET `/workflows/executions/:id/nodes` | 普通成员无输入/输出引用或值；Owner/Editor 保留引用和已提交输出，输出去凭据；未知自由文本 error 改为固定说明，保留安全错误分类 |
| GET `/workflows/executions/:id/logs` | 仅事件 ID/type/time，数据库事件 payload 不返回 |
| `/workflows/executions/:id/snapshot`、`/events` | 未开放，404；无独立 Snapshot/Job Event 原文路由 |
| GET `/tasks`、`/tasks/:id`、`/runs/:id` | Admin/Viewer 白名单元信息，不含 intent、planDetail、planSnapshot、creationContextSnapshot、contextSnapshot、步骤或日志正文；Owner/Editor 递归去凭据 |
| GET `/tasks/:id/invocations` | Admin/Viewer 仅 ID/归属/状态/时间；Owner/Editor 去凭据后保留业务 payload |
| Workflow Studio | Local Studio 使用原 Local Service；Server 工作区仅消费服务端投影 |
| 未来 Canvas Binding 选择器 | 尚未实现。不得从摘要伪造 nodes 或通过 Local 回读补全；后续使用按权限开放的稳定节点 ID 查询 |

检查的 Review/Export 业务查询没有独立的 Workflow Definition/Execution Snapshot 读取入口；原始执行快照仅由内部 Repository/Scheduler 使用。本轮未扩展这些模块。

## 3. 权限矩阵

| 角色 | Definition 读 | 业务参数 | 凭据 | 写 / 执行 |
| --- | --- | --- | --- | --- |
| Owner | detail | 是 | 否 | 是，保留既有 capability gate |
| Editor | detail | 是 | 否 | 是，保留既有 capability gate |
| Admin | summary | 否 | 否 | 否 |
| Viewer | summary | 否 | 否 | 否 |

`workflow.read`、角色策略及生产 Registry 均未修改。跨项目资源 ID 返回 404；无会话返回 401。`full`、`include`、`role`、`projection`、搜索/排序参数不能改变投影。现有 Definition 列表最多 50 条，未新增分页语义；Execution 分页继续沿用原有项目/过滤条件绑定游标。

## 4. Response Projection

实现：`server/src/modules/workflow-projection/response.ts`。

- `kind: "summary"`：显式白名单 `id/projectId/revision/createdAt`，名称固定为 `Workflow`。没有安全名称约束的用户自由文本、描述、标签、节点名称和未知字段全部排除。不会假装摘要具有可执行空图。
- `kind: "detail"`：保留业务 name、节点 ID/type/parameters、v2 节点版本与端口、边与关系类型；顶层/节点扩展字段不自动透传。兼容 v1 与 v2 读取。
- 递归移除 API/access key、token、secret、credential、Authorization、password、private key、headers/auth 等凭据容器，覆盖数组和嵌套对象；同时遮盖同一响应内凭据值的重复出现、Bearer/Basic、私钥段、常见 `sk-` 格式和 URL 用户密码/敏感查询值。
- 无数据库写入、快照改写、SQL 迁移；不向 Scheduler 提供脱敏对象。
- Workflow 错误响应保留 status/code/retryable/requestId，message 使用固定安全说明，不回显校验输入或数据库内容。

## 5. 写入与前端兼容

Server Definition 页面依据 `kind` 展示详情或只读摘要。Admin/Viewer 无编辑输入和保存按钮。Owner/Editor 名称更新只发送 `{name, expectedRevision}`；服务端从同项目原 Definition 合并未提供的 nodes/edges，再走原有 revision/validator/repository。不将响应 DTO 作为写入模型，含 `kind` 的请求被拒绝。显式 null 图字段仍交原校验拒绝。

当前 v2 writer capability gate 继续生效：能够读取 v2 不意味着旧命名编辑接口能够写入 v2。历史非法凭据记录可以安全读取，但原 writer 仍会拒绝写入，不会为了修复展示而改写历史。

API 响应保持 `Cache-Control: no-store`。前端刷新身份、切换账号/项目/角色、退出、页面隐藏时清除 Workflow 数据和 Task 详情；请求代次阻止迟到的旧身份读取重新填充缓存。重新可见时重新读取身份和角色。Local Studio 未改动，Server 不回退到 Local。

使用 impeccable 的现有产品样式基线，仅补充摘要样式和窄屏 min-width/换行约束，未重做 Canvas 或 Workflow 编辑器。

## 6. 测试证据

专项：`npm run test:p09-c01-g01`，18 项。包含四角色真实 HTTP + PostgreSQL、列表/详情/历史/query 绕过、业务参数保留、嵌套凭据、未知字段、Task/Run/Invocation 旁路、Snapshot/Events 未开放、日志 payload 隐藏、未登录/跨项目、错误响应、降权、DTO 回写拒绝、名称保存不改图、旧 revision 和 Execution Snapshot hash 不变。

浏览器：`node --experimental-strip-types scripts/p09-c01-g01-browser.mjs`，独立 Chrome 临时 profile、真实服务端/PostgreSQL、禁用 Worker。验证 Owner detail、账号切换、Admin/Viewer summary、Editor 改名保留图、降权、退出；用 CDP 延迟 Owner 响应，在切换 Viewer 后放行，确认不会重新填充旧参数。390px 截图人工复核并断言无页面横向溢出。截图：`/tmp/forge-g01-viewer-narrow.png`；日志：`/tmp/forge-g01-browser.log`。

最终代码连续两轮结果（日志 round3 / round4）；R1～R4 各两轮（日志 round1 / round2）：

| 检查 | 第一轮通过 / 失败 / 跳过 | 第二轮通过 / 失败 / 跳过 |
| --- | --- | --- |
| npm test | 428 / 0 / 0 | 428 / 0 / 0 |
| npm run test:postgres | 244 / 0 / 0 | 244 / 0 / 0 |
| R1 HTTP E2E | 21 / 0 / 0 | 21 / 0 / 0 |
| R2 多 Worker | 24 / 0 / 0 | 24 / 0 / 0 |
| R3 故障恢复 | 29 / 0 / 0 | 29 / 0 / 0 |
| R4 现有性能/集成脚本 | 1 / 0 / 0 | 1 / 0 / 0 |

G01 的 18 项已纳入 npm test / test:postgres，不额外累加。typecheck、lint、build、git diff --check 均 exit 0。运行摘要见 [机器可读证据](c01-g01-test-results.json)。日志保存在 `/tmp/forge-g01-*`；包含最终两轮 full/postgres、R1～R4 各轮及浏览器日志。R4 的 1 是 Node test 顶层测试数，不把内部样本数算成独立测试。

首次专项执行时，含凭据的夹具被现有 writer gate 拒绝（1 通过 / 1 失败，夹具初始化失败）；未放宽生产校验，改为仅在测试库直接插入历史非法样例，以验证兼容 reader 的防泄漏。修正后专项 18/18，通过了后续完整回归。既有 C4 业务 API、B03 Execution API、B04 Scheduler 和 R1～R4 的断言没有放宽，未添加跳过。

浏览器脚本也提供 `npm run test:browser:p09-c01-g01` 入口。

## 7. 遗留风险与 C01 恢复条件

- Summary 的固定名称是有意的保密行为：后续若需要不同的可读标签，需先定义安全标签合同，不能重新返回未经约束的用户名称。
- 递归去凭据是 API 出口防御，不是任意文本的语义 DLP。无格式、无凭据字段标识且被人为放进业务 Prompt 的任意字符串无法可靠识别为凭据；服务端凭据不得进入 Definition/Prompt 的既有存储边界继续适用。当前 writer 已拒绝已知凭据键，测试专门注入历史非法记录验证读取防护。
- 已经合法交付给客户端的数据不能远程撤回；后续请求按当前权限重新投影，客户端在身份/角色重新读取和页面隐藏后清理。未引入推送式角色撤销协议。
- R1～R4 只报告现有脚本的回归退出状态；本轮不把 R4 的既有测量口径解释为新的容量承诺，也不重做性能验收。
- G01 验收后可以恢复 C01。Binding、节点选择器、整组 revision 升级及 C02～C05 均未实施；本轮完成后停止等待验收。

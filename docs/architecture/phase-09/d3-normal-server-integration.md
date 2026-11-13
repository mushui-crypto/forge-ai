# D3｜正常 Server Text Executor 接线

**Normal Server Integration / Stub Verified**。D2 Development Accepted / Closed。正常 Server 的真实 Provider 验证另行记录，生产发布继续 Blocked。

## 装配和边界

- `FORGE_WORKFLOW_TEXT_ENABLED` 默认关闭。正常 Server 需有自管 PostgreSQL 连接并启用 Worker。启用后只对「魂契」Server Project ID `be2b6ab1-625f-4839-98a5-c84e44f294bc` 开放，以 [D2 项目映射](d2-soul-project-mapping.json) 为准。映射原始验证环境为隔离验收库，正式启用前需确认目标环境中的项目身份。
- 复用 D2 Registry、Workflow Scheduler、TokenBox Adapter、Invocation 与 Output Commit。服务端固定 `gpt-6.1-sol`，每 Run 最多一次非流式派发，Prompt 上限 512 UTF-8 字节，输出上限 256 tokens，Provider 超时 90 秒。模板创建和派发分别检查有效权限。
- `FORGE_WORKFLOW_TEXT_PROJECT_DISPATCH_LIMIT` 可设正整数，跨 Worker 累计统计项目派发预留。留空采用每 Run 限次，符合此前无金额上限的决策。该参数是调用次数额度。待对账派发保留其预留。
- 已落盘的 staged 结果由 Worker 恢复提交。无法确定上游结果的 Invocation 标记 `outcome_unknown`，Run 暂停。用项目、Run、Invocation ID、时间和可用的 Provider request ID 人工对照上游请求与用量记录。系统不会自动重发。额度耗尽等已知派发前拒绝走明确失败。
- Prompt 通过既有 Definition、Execution Snapshot 和输出链路持久化。创作数据继续遵循项目读取权限。生成记录与资产版本分离，由用户选择是否 Promotion。E1-B / Review 继续 Deferred。

## 接口契约

基础路径 `/api/v1/projects/{projectId}/workflows/text-runs`。使用正常 Server 的会话和项目授权。POST 沿用 Origin、CSRF 和 `Idempotency-Key`（8–160 字符）。

| 方法 | 请求 | 成功响应 |
|---|---|---|
| GET | 当前 Server Project ID | `200`，`data.enabled` 与 `data.templates`。项目 Owner 或 Editor 可发现启用的 `{id:"text.generate.v1",maxPromptBytes:512}`。 |
| POST | `{"templateId":"text.generate.v1","prompt":"描述一把月银短刃"}` | 首次接受 `202`，同键重放 `200`。返回 `templateId`、`definitionId`、`definitionRevision`、`executionId`、`taskRunId`、`outputNodeId`、`pollUrl`、`replayed`。 |

服务端创建由 `asset.text@1 → ai.text.generate@1` 组成的 v2 Definition 并启动项目级 Run。客户端使用自己的提交键，无需准备 Definition 或资产。相同项目和用户的同键同输入恢复同一 Definition 与 Execution，输入变化返回 `409 IDEMPOTENCY_CONFLICT`。Definition 准备与排队是两个持久化步骤。若排队前中断，重放原键继续使用已准备的 Definition。

未登录为 `401`，Origin/CSRF 失败为 `403`，无执行权限或已撤权为 `404`，不合法的模板或 Prompt 为 `422`，功能未启用为 `503`。沿用 Workflow 提交频控，可能返回 `429`。Worker 派发阶段的额度拒绝通过 Run 状态返回。

## 定向验收

`node --experimental-strip-types --test scripts/p09-d3-normal-server.test.mjs scripts/p09-d2-text.test.mjs`，**10 通过 / 0 失败**。正常 Server 测试通过 HTTP 使用测试专用 Provider 注入，真实 PostgreSQL 隔离库由夹具创建和清理。该测试以临时项目验证同一 allowlist 机制。真实项目的配置身份来自 D2 项目映射。

| 条件 | 证据 |
|---|---|
| 默认关闭、项目隔离、会话与权限 | 正常 Server 测试覆盖缺省关闭、另一有权限项目、匿名、Viewer、撤权、非法请求。D2 测试覆盖已排队后撤权，零派发。 |
| 限次、幂等及重复派发 | 并发同键返回同一 Definition 和 Run，重启后仍返回原 Run。同键异内容冲突。正常 Server 项目限额 3，第四个 Run 明确失败且没有 Invocation。D2 两个 LLM 节点只派发一次。 |
| 取消、超时与待对账 | 正常 Server 运行中取消触发 Stub 的 AbortError。超时保留 unknown，重启并重放原键无新增调用。D2 覆盖派发前取消及未决派发 Worker 租约过期。 |
| 持久化与恢复 | 正常 Server 校验同 Run 的 Invocation、TaskRun、用量、Output operation ID、Output 正文及 Simulation 标记，生成后资产数为 0。D2 测试覆盖 staged 结果在 Worker 丢失后恢复及手动 Promotion。 |

类型检查与 ESLint 均通过。本次真实计费调用数为 0。

## D4 前端接入

产品确认交互后，前端用当前项目发现模板能力，以同一提交意图保留原请求和幂等键。接收 Run 后用 `pollUrl` 恢复状态，通过节点 ID `generate` 找到对应 NodeRun，再用现有分页 Outputs 和 Attempt 接口展示生成结果。遇到 `outcome_unknown` 时显示待核对状态，并保留原 Run。用户保存时调用现有 Text Promotion，下载用返回的固定 AssetVersion。

D3 Run 是项目级记录。画布归属和刷新后从画布定位 Run 的方式由 D4 交互方案决定。正常 Server 的真实 Provider 验收仍需核对目标环境中的「魂契」项目身份、服务端模型配置及对账条件，经单独授权执行一次并核验同 Run 的 Invocation、用量和 Output。

## Git 基线复验

独立工作树验证通过。D2/D3、C03、E1-A、G03 定向测试共 31 项，C01/C02 共享契约与服务回归共 46 项。类型检查、ESLint 和生产构建通过。真实付费调用为 0 次。

仓库内的 D2 和 E1-A 浏览器 JSON 为验收摘要。完整原始记录、截图及运行日志保留在原验收工作区。

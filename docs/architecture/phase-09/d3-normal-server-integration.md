# D3｜正常 Server Text Executor 接线

**Normal Server / Real Provider Accepted**（2026-11-14）。D2 Development Accepted / Closed。生产发布继续 Blocked。

## 装配和边界

- `FORGE_WORKFLOW_TEXT_ENABLED` 默认关闭。正常 Server 需有自管 PostgreSQL 连接并启用 Worker。默认项目范围为「魂契」Server Project ID `be2b6ab1-625f-4839-98a5-c84e44f294bc` 开放，以 [D2 项目映射](d2-soul-project-mapping.json) 为准。映射原始验证环境为隔离验收库，正式启用前需确认目标环境中的项目身份。
- 配置有效的服务端文本供应商后，可用 `FORGE_WORKFLOW_TEXT_ALL_PROJECTS=true` 向所有项目的 Owner 和 Editor 开放文本模板。生产启用前可按项目配置派发额度。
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

类型检查与 ESLint 均通过。上述 Stub 回归的真实调用数为 0。

## D4 前端接入

产品确认交互后，前端用当前项目发现模板能力，以同一提交意图保留原请求和幂等键。接收 Run 后用 `pollUrl` 恢复状态，通过节点 ID `generate` 找到对应 NodeRun，再用现有分页 Outputs 和 Attempt 接口展示生成结果。遇到 `outcome_unknown` 时显示待核对状态，并保留原 Run。用户保存时调用现有 Text Promotion，下载用返回的固定 AssetVersion。

D3 Run 是项目级记录。画布归属和刷新后从画布定位 Run 的方式由 D4 交互方案决定。

## 正常 Server 真实 Provider 验收（2026-11-14）

同一 54330 PostgreSQL 实例上的 `forge_ai_test` 有 772 条排队或运行中的 Workflow 作业。正常 Worker 扫描整库，本次在该实例新建专用库，应用当前迁移并保留「魂契」原项目 ID、当前 Context 和测试 Owner。专用库未复制原队列。通过正常 Server 入口启用文本功能并设置项目派发额度为 1，使用测试 Owner 会话提交一次。

HTTP 202 接受请求，Run 和 TokenBox Invocation 均成功。用量为 29 输入 tokens、63 输出 tokens、总计 92 tokens。同一 Run 的 TaskRun、节点和 attempt 已核对，Output 的 operation ID 等于 Invocation ID，simulation 为 false。认证内容接口返回 HTTP 200，正文为 123 字节。证据含上游请求 ID 和正文 SHA-256。两次临时 Server 进程均已停止，第二次启动仅核对原 Run，派发总数仍为 1。专用库保留供复核。见 [真实 Provider 验收证据](d3-real-provider-evidence-2026-11-14.json)。

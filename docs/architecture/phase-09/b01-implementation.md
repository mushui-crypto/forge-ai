# P09-B01｜Definition v2 契约与兼容实现

日期：2026-11-11。范围仅为域契约、只读兼容解析、Registry、静态 Graph 校验及确定性依赖解析；不开放调度、API、数据库写入或 Canvas UI。

## 实际代码

- `src/infrastructure/repository/domain.ts`：新增 `WorkflowDefinitionV1`（保留现有 `WorkflowDefinition` 同义型）、`WorkflowDefinitionV2`、`WorkflowPort`、`WorkflowDataType`、`WorkflowEdgeV2` 与 `PersistedWorkflowDefinition`。原 v1 writer、WorkflowService 和历史 snapshot 字段未改。
- `src/infrastructure/repository/workflow-node-registry.ts`：`createNodeRegistry` 校验重复注册、schema/version 标识、端口方向和执行声明；注册表复制并冻结 manifest，resolve 必须精确匹配 type、node schema、registry version。内置 catalog 包含 9 个能力占位定义，均为 `unsupported` / `executable:false` / 无 executor。现有 Agent Provider 工具并不是 Workflow node executor。Provider model 版本独立放在 parameters.model。
- `src/infrastructure/repository/workflow-graph.ts`：`readWorkflowDefinition` 做外部数据运行时校验；v1 `from/to` 仅映射成 null ports 的 dependency，不推断 data；未知 schema 返回 `UNSUPPORTED_SCHEMA`。v1 原文不修改，规范化结果深冻结且单独复制。未知节点保留 parameters，报告只读、可展示但不可执行。`validateWorkflowGraph` 分别返回 structurallyValid/displayable/executable/readOnly 和结构化 issues。`resolveWorkflowDependencies` 排除 reference，按 node ID 稳定排序并提供根、上游和下游闭包。`guardWorkflowWrite` 是领域级 revision/schema gate。
- `scripts/p09-b01-contract.test.mjs`：56 个 node:test 契约场景。

## 行为及边界

v2 使用既有 `id/type/parameters` 命名，补充 `schemaVersion:2`、每节点 `nodeSchemaVersion` / `registryVersion` 和 input/output port manifest。模型版本不复用 registry version。Data edge 要求有效 output→input 端口及精确数据类型匹配，并隐含依赖；dependency 不带端口且只建依赖；reference 可空端口，非空端口会校验，但不进入执行 DAG。Data 和 dependency 的合并图必须无环。required input 与多重输入基数会校验。config 校验白名单字段和基础类型；拒绝凭据字段、Bearer/API key 样式值、data/blob/javascript URL，错误中不回显输入值。

未知 schema 明确失败。精确 Registry manifest 不可用不会回退 latest。未知节点及 unsupported/deprecated manifest 可以读展示，不能执行或经 `guardWorkflowWrite` 破坏性保存。写保护要求身份不变、revision 递增一版，并拒绝低版本 writer 覆盖 v2。

## 有意未接入的持久化边界

Local IDB、PostgreSQL、Workflow Repository/Service、Server router 仍使用原 v1 持久化合同；本阶段没有把 `guardWorkflowWrite` 接到这些写入口。因此它证明并测试了领域保护规则，但旧 API/仓储的实际 v2 写回仍需后续授权改造和 contract tests；目前不应向这些入口开放 v2 writer。无 DB migration、旧数据迁移、自动同步、Scheduler 或新 API。历史 execution snapshot 不改写。

## 验证

新增契约测试：56/56 通过。项目完整 `npm test`、typecheck、lint、build 与 `git diff --check` 的实际结果由本次交付记录；无付费 Provider 调用。浏览器回归不适用，因为无 UI 和现有 runtime 路径改动。

## 限制与 B02 前置条件

1. 为真实 Workflow 节点逐个确定配置 schema 的正式 digest、能力状态、executor/adapter 版本和权限；不得把当前 placeholder 误解为可运行节点。
2. 用现有 v1 真实 demo/历史 fixture 做兼容契约，明确 v1 graph 在后续执行适配中的 capability 行为；当前测试 fixture 使用独立 test manifest。
3. B02 前设计并验证 Repository/API capability gate，使旧 writer 无法覆盖 v2，同时保留 Local/Server 边界、revision 乐观并发、项目权限和历史 snapshot。
4. 对未知字段、敏感 key/value 策略及错误 code/message 做服务端安全审查；`ContractError` 只承载安全通用信息，详细 issues 当前为纯内存校验报告。
5. 已批准 ADR 规定的 Binding、executionPlan、Worker/Queue、PG API、审查/隐私能力不在本 B01 交付内。B02 可开始方案拆解，但 runtime 开发应等上述 capability gate 和真实 Registry 合同评审完成。

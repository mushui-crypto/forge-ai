# P08 执行状态

日期：2026-11-10  
状态：**工程与浏览器验收证据已完成；等待产品负责人验收**

## 已完成

- 已实现并保留 ADR v5 的三个增量 IndexedDB store，不迁移或清除已有业务数据。
- AgentPlan 结构化校验、五个项目作用域 Tool、Mock/TokenBox 模式区分、ModelInvocation 追踪已完成。
- 真实 Chrome + TokenBox 完成 R1：真实模型生成合法计划；`project_context.get` 返回结果反馈给模型；模型选出 `asset.list`；两个 Tool 均成功；TaskRun 成功。
- 修正 TokenBox strict JSON Schema 的决策参数形状；动态参数依然由 Tool Registry 的逐 Tool 校验把关。已知 schema/HTTP 失败只会在用户明确继续时发起新模型尝试；未知结果不会自动重放。
- Workflow 启动现会调用 Agent，并复用已关联的 TaskRun；测试覆盖依赖节点、等待 Review、批准后 Agent 恢复及 Workflow/TaskRun 完成，未重复创建 TaskRun。
- Agent 扩展记录写入现与类型化 `command_receipts` 同处一个 IndexedDB 事务；Operation Journal 可验证并恢复 receipt。注入收据已保存、Journal 尚未推进的中断后，向前恢复成功。
- UI 展示 Mock/TokenBox、当前步骤、Invocation ID、TaskRun ID、Request ID、usage、错误与 uncertain 状态；uncertain 调用会禁用继续，避免重复模型计费。保留 Noto Sans SC 中文正文与 Oxanium 标题令牌，未做整体重设计。
- P08 隔离服务测试覆盖 TokenBox 模式、两个 Tool、真实结果反馈、跨项目拒绝、Receipt 恢复与 Workflow 审核恢复。

## 真实请求记录

- 成功真实请求与工具结果详见 `model-invocation-report.md`、`real-tool-execution-report.md`。
- 浏览器为 Chrome 中 `localhost:5174` 的独立源和独立测试项目；没有触碰 `localhost:5173` 的用户工作区。
- 真实运行仅包含两次成功结构化 LLM 请求；没有执行 Image、批量生成或压力测试。供应商未返回可核验费用，费用不填报。
- 早期一次决策请求因 strict-schema 不兼容收到 HTTP 400；之后用户明确点击继续发起一次修正后的模型决策并成功。未知结果不自动重试。

## 验收状态

- R1 真实 Agent、结构化计划、两个正式 Tool、基于结果的下一步决策、Invocation/TaskRun 记录：**已验证**。
- R2 Agent 独立执行、Workflow 调用 Agent、依赖步骤、Review 等待/批准/恢复：**服务集成测试通过**；Reject/Request Changes 使用现有 Review/Workflow 正式服务与既有回归覆盖。
- R3 Journal/Receipt 幂等、收据后中断向前恢复：**服务测试通过**。跨 Repository 不作为原子事务；外部模型调用永远不作为安全重放操作。
- 最终 E1、F1、G1 真实 Chrome 浏览器回归均通过；细节与范围见 `browser-test-results.md`。
- `npm test`（两次）、`npm run typecheck`、`npm run lint`、`npm run build` 均通过；细节见 `regression-report.md`。
- 未对真实 TokenBox 请求执行双标签网络故障/超时重放测试，以免产生意外重复计费；该边界由服务层故障策略和确定性测试覆盖。

P09 未启动；Notion 未调用。停止于 P08，等待产品负责人验收。

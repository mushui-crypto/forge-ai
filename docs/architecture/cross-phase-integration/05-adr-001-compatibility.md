# ADR-001 与 P04.5 兼容性

## 来源及证据边界

- [项目主页 ADR-001](https://app.notion.com/p/411ac9046c5581a29b22fffd2091b287)：一个 Game Director 作为入口，共享项目上下文与 Task / Run；Workflow Runtime 支持长任务、依赖、审批、恢复；编辑器为高级可选能力。
- [工程架构 ADR-001](https://app.notion.com/p/410ac9046c55814a8c55d261dbfa0485)：自然语言、画布、编辑器、手动 Workflow 均进入共享 Task/Run；简单任务可直接使用 Tool；保留旧 Workflow 原型和历史；不预设多 Agent。
- [路线图与 V1.0 PRD](https://app.notion.com/p/411ac9046c55812aa3c6cdbab9339cdb)：项目、资产、版本、任务与审核共享；真实引擎和模型选型待验证。该路线图是产品目标，不证明当前工作区已完成。
- [模型能力与成本](https://app.notion.com/p/411ac9046c55811b9930eaf117221ce5)：调用记录版本、用量、预算、失败与重试；Model Router/Skill 是独立能力。

Notion 页面标记 ADR 已确认，但页面 verification 元数据未认证；以上结论使用其正文。模型页面“尚未接入真实 AI”为历史状态：当前仓库存在 TokenBox 网关/Adapter 与 UI 调用代码，本轮没有验证凭据或真实请求。Mock Workflow 与该服务端代码是不同执行路径。

## 八个问题

1. **是否仍以 WorkflowRun 为主任务实体？** 统一模型没有：[`TaskRun.workflowRunIds`](../../../src/execution/domain.ts) 可为空，直接 Mock Run 可执行。P04 高级界面仍围绕 WorkflowRun 展示，不能据此推翻统一模型；应确保其他入口不依赖它。
2. **是否需要统一 Task / Run？** 需要，但已有 `Task`、`TaskRun` 和 `forge-execution-v1`；在其上补齐快照与引用，以契约/别名表示 Run，避免另建同义存储。
3. **AgentTask 是否迁移为 Task？** 新统一 `Task` 已存在；`phase04/model.ts` AgentTask 是旧/视图形状，`agent/mock.ts` 是旧 TaskStore。逐项只读映射并保留原 ID/来源，不强行重写或猜项目。
4. **TaskRun 是否迁移为 Run？** 在概念层视为 Run 的现有实现，先兼容原 `taskRunId` 和存储；是否重命名物理字段属于可选决策，不是 ADR 强制要求。
5. **WorkflowRun 如何关联 Run？** 作为 WorkflowExecution，`taskRunId` 指向所属 Run；一个 Run 零到多个执行。高级编辑器从独立入口启动时创建或关联 Task/Run；旧历史无可靠父项则只读未归属。
6. **ReviewRecord 如何关联 Run？** 权威记录带 `projectId/runId`，可选 `workflowExecutionId/nodeRunId`；现有 Phase 04 review 在 legacySnapshot 中，统一 ApprovalRequest 又维护状态，需要适配和可追溯 action。重复批准必须采用稳定幂等键并与输出版本形成可恢复提交。
7. **AssetVersion 如何关联来源？** 结构化 `sourceTaskId/sourceRunId`，可选 workflowExecutionId/nodeRunId、canvas document/object；Version 本身保存素材引用和规范快照。旧字符串仅保留原文，不从中猜测关联。
8. **新增 Agent Task Workspace 要改数据结构吗？** 展示层不需要另一套 Task/Run；可以新增投影及查询接口。要支持资产与规范执行快照、真实调用元数据和审批来源，需要对现有契约做兼容扩展及版本化校验，而不是要求页面自存状态。

## P04.5 原型对照与修订建议

| 现状 | 判断及建议 |
|---|---|
| `src/assets/migration.ts`、`repository.ts` 有独立 Asset/Spec/Version、备份、来源标记、只读原始快照、回滚函数和内存测试 | 可作为实现起点；未被 App/P03 导入，不能直接称为完成迁移。先补领域接口及应用级启用、回滚和跨标签页约束。 |
| Version 是内嵌数组，有稳定 ID、parent、规范快照、实际元数据及 current pointer | 与已确认不可变版本方向一致；`status/checked` 仍内嵌不可变版本，应将可变生命周期拆出。初始版本 `specificationSnapshot:null`，需在正式创建路径显式绑定规范，旧数据未知时保留 null。 |
| `source` 为字符串；origin 包含 Canvas IDs；Review 去重保存 reviewId/project/asset/workflow/node/version | 补结构化 Task/Run 来源与运行时项目/资产/规范/版本/definition 快照；ReviewService 应先验证真实 ReviewRecord、Run 和 node 归属，再以命令 ID 做幂等提交。原型直接接收 approval 对象，未证明审核权威来源。 |
| 新 key/旧 key 分离，快照包含同源全部 localStorage，切换标记只被原型读取 | App 仍直接写旧 key，不能现在切换为 v2；先界定唯一写入者、项目/导出所在域、原始数据保留、写入竞争、用户恢复与回退。复制全部同源 key 的隐私和配额需设计。 |
| 跨 key 同步 | localStorage 无跨 key 原子事务。审批产生版本需 journal/回执、失败注入、重放和并发测试；当前单 key 去重不是整个事务的证明。 |

以上不修改 [P04.5 已批准提案](../../audits/phase-04.5/implementation-proposal.md)；此前用户补充的稳定字符串 ID、版本不可变、规范修改不自动生成版本、执行快照、审批幂等和完整旧快照/回滚要求继续有效。

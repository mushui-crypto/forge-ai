# P09 真实资产生产差距

## 目标链路逐段核对

| 步骤 | 当前实现 | 状态 |
|---|---|---|
| 创作意图 | Agent Workspace 创建正式 Task；上下文快照可用 | 有正式数据，但计划与产出由 Mock。 |
| Asset Specification | 资产规格由 AssetService / UI 表单保存；TokenBox 结构化 Schema 是通用摘要 | 没有 LLM 生成、校验和确认资产规格的链路。 |
| Agent 任务规划 | TaskPlan / 确认 / TaskRun 均存在 | 计划来自 MockAdapter，不是模型计划。 |
| 模型调用 | TokenBox LLM stream / structured 与 Image endpoint 存在 | 与正式 TaskRun 分离，没有持久 ModelInvocation；未发现真实生成证据。 |
| 图片生成 | Gateway `/api/ai/image` 会返回 URL 或 Base64 data URL | 前端生成方法没有当前调用方；没有结果导入路径。 |
| MaterialStorage | 支持实际 Blob 写入 IndexedDB、元数据、校验和固定 | Mock Agent 输出走此服务且标记 `mock: true`；手动上传有真实素材路径。TokenBox Image 输出未转 Blob/写入此处。 |
| AssetService / AssetVersion | 支持创建、追加、恢复版本、素材固定和删除恢复 | 已有且可复用；目前 TokenBox 输出未调用。 |
| 审核 | ReviewService / ReviewRecord 与批准分支存在 | Mock/手动 Asset 可走；真实模型结果尚未进入审核。 |
| 导出交付 | ExportService 支持从素材建立正式导出记录及下载 | I1 验收的真实是本地材料与下载；并非真实 AI 生成资产的完整交付。 |

## 断点

1. `AgentWorkspace → useAiTaskManager` 只关联可选 Task ID；不会启动/完成同一 TaskRun。
2. 图片 API 响应只设置 React state，没有将 data URL 解码成 Blob 或将下载 URL 安全导入成 Blob。
3. 缺少模型调用结果与 `AssetSpecification` 的绑定、通过检查后写入 AssetVersion 的正式命令。
4. 调用失败、浏览器刷新、上游已生成但客户端未收到响应时没有 Journal Recovery；重试可能重复扣费。
5. Image 返回的 URL 有效期/访问控制未知；Base64 data URL 可能远大于当前 UI state，不能直接当作长期资产存储。

## 现有可复用服务

`Service Graph`、Operation Journal、OperationRecoveryService、TaskService、WorkflowService、ReviewService、AssetService、MaterialStorage、ExportService 已覆盖多数状态与文件生命周期。不应另建一套资产库、版本库、审核或恢复机制。P09 的主要新增工作是把模型请求/结果适配进这些已验收服务，并明确跨服务幂等与失败恢复。


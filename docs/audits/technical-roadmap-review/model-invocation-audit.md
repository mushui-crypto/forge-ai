# ModelInvocation 审查

## 现有数据形状

当前正式 Repository domain 有 Task、TaskRun、TaskStep、WorkflowExecution、WorkflowNodeRun、ReviewRecord、ArtifactReference 等数据，但没有可持久化的 `ModelInvocation`。

需要区分两类已有数据：

1. `src/execution/domain.ts` 的旧 `Invocation` 是 `{id, taskRunId, projectId, kind: 'tool' | 'model', status: 'mock', description}`。旧 `createRun()` 实际只创建 `kind: 'tool'` 的 Mock 记录；`ModelInvocation` 只是 `Invocation` 的类型别名。此旧 Storage 不在当前正式 Service Graph 调用链内。
2. `src/ai/tokenbox-adapter.ts` 的 `ModelUsage` / Gateway usage record 包含 `requestId`、`projectId`、可选 `taskId`、`providerId`、`keyRole`、`modelId`、token 计数、耗时、mode 和时间。它仅表示成功响应的用量摘要，不能替代正式调用聚合。

## 要求字段覆盖

| 字段 | 当前状态 |
|---|---|
| Invocation ID | Gateway 成功返回的 `requestId`；未持久化为领域 ID。 |
| Task ID | 可选 `taskId`，由 UI 单独传递。 |
| TaskRun ID | 没有；不能核对它确实执行了该调用。 |
| Provider / Model | usage record 有。 |
| Input / Output | 无持久记录或内容引用；当前 Hook 仅在页面 state 临时保存结果。 |
| Token Usage | 支持 input/output/total tokens，字段可为 null；Image 常为 null。 |
| Cost | 没有金额、币种、定价版本或费用来源。 |
| Status | 正常结果有隐含成功；失败和取消没有持久 Invocation 状态。 |
| Started / Completed At | 只有单一 `createdAt` 和耗时，缺少成对时间。 |
| Error | 失败以 HTTP 错误/组件 state 呈现；未与 TaskRun / Journal 关联。 |
| Recovery / Idempotency | Gateway 不持久请求命令和外部调用结果；客户端超时后不能判定供应商是否已经处理。 |

## 建议复用方式

进入 P05 补齐时，优先把最小 Invocation 放入已有正式 TaskRun / Execution Repository 关联体系，并使用现有 Journal 的操作标识和恢复语义。用量和状态保存在正式存储；输入/输出建议以最小必要摘要、摘要哈希或受控素材引用记录，避免把密钥或完整敏感上下文写进日志。不要在 `src/execution` 旧 Store、Gateway 内存数组和新数据库里各建一套记录。

## 结论

已有字段无法构成 P05 要求的 ModelInvocation。当前 TokenBox 用量只能用于实验性展示或短期开发诊断，不可用于成本对账、任务恢复、审计或生产分析。


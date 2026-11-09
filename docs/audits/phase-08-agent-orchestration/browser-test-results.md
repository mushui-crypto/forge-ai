# Browser Test Results

日期：2026-11-10

## 手动真实 Chrome + TokenBox

- 使用 Chrome 中隔离的 `localhost:5174` 页面和项目；保留 `localhost:5173` 用户项目原状。
- TokenBox `gpt-6.1-sol` 返回的计划被本地 Schema 校验后由用户确认。
- Agent 调用 `project_context.get`，将实际结果反馈给 TokenBox；TokenBox 决策后调用 `asset.list`。两项只读正式 Tool 成功，TaskRun succeeded。
- 运行 ID、Invocation ID、Request ID 与真实 usage 见 `model-invocation-report.md` 和 `real-tool-execution-report.md`。
- 早先一次模型决策因 strict schema 兼容问题 HTTP 400。用户显式继续后，修正请求成功。刷新不会自动发起该重试。
- TokenBox 测试全程无画布/资产写入；供应商费用未返回，未推算费用。

## P08 服务层

- `scripts/p08-agent-runtime.test.mjs`：TokenBox 分支/计划/多 Tool/决策反馈/跨项目防护/Journal Receipt 中断恢复/Workflow Review 批准后恢复均通过；模型 Provider 使用确定性测试替身。
- 该测试不替代上面的真实 TokenBox 证据。

## 浏览器回归

- `npm run test:browser:e1` 覆盖真实 Chrome 页面上的 Mock TaskRun 生命周期、页面刷新恢复、项目隔离和双标签相同命令幂等。
- P08 Workflow/Review 服务集成不等于 TokenBox 多标签网络中断测试；真实 TokenBox 并发/超时竞态没有为验收而重复计费。

最终命令结果见 `regression-report.md`。

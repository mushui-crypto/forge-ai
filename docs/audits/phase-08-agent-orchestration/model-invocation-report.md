# ModelInvocation 报告

## Chrome 中真实 TokenBox Agent Run

项目与测试数据在 `localhost:5174` 独立 Chrome 来源的 IndexedDB；项目仅含本轮隔离验收数据。

| 字段 | 真实返回/本地关联值 |
|---|---|
| Provider / Model | `tokenbox` / `gpt-6.1-sol` |
| Task ID | `task-ecd11a8c-4b39-4c91-8e85-c7cae8e33e2d` |
| TaskRun ID | `task_run-3dc1c966-d228-443a-a400-6b91c0f3211e` |
| 计划 Request ID | `d42b74f5-76f9-4231-8931-08010c46d695` |
| 计划用量 | 534 input / 495 output / 1,029 total tokens；16,109 ms |
| 下一步决策 Request ID | `61d9c62c-b9ce-4226-84bd-43d9dd948fc5` |
| 决策用量 | 795 input / 150 output / 945 total tokens；6,703 ms |
| Run 内累计成功模型用量 | 1,329 input / 645 output / 1,974 total tokens |
| 调用结果 | 两个 TokenBox Invocation succeeded；Agent Run 与两个 Tool 步骤 succeeded |
| 费用 / Provider Invocation ID | 未由供应商返回；不估算/不伪造 |

模型调用总时长不是包含 Tool 执行的 TaskRun 总时长。request ID 与 token usage 均来自 Gateway 成功响应；Invocation ID 和 TaskRun ID 为应用本地持久化标识。

## 失败边界

- 早期一次真实 `agent.next_step` 调用因 strict-schema 不兼容收到 HTTP 400，记录为失败且不含供应商 Request ID/usage。用户明确点击继续后，修正后的新请求成功。失败响应缺少用量，故报告不推断是否计费。
- 请求超时、刷新时仍 pending 的模型调用会转为 `outcome_unknown`，绝不自动重放。
- 日志/界面记录失败信息并脱敏；没有 API Key 写入浏览器请求、Invocation 或审计报告。

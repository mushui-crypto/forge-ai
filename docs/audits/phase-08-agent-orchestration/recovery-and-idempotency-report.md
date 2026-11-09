# Recovery and Idempotency 报告

## Journal / Receipt

- 每条 Agent 扩展记录更新建立 `AgentRuntimeService` Journal 操作，并声明所属 Task 项目目标。
- DTO 写入与 `command_receipts` 类型化回执在一个 IndexedDB 事务中提交；Journal 只在验证 receipt 的 project、operation ID、payload hash 后进入 `domain_committed/completed`。
- Journal 的 pending recovery 可以读取 Agent receipt 并向前完成；无 receipt 时调用确定性 Agent record handler 重放本地存储操作。
- 故障注入在 receipt 已与扩展记录提交、Journal 尚未推进的边界中断；P08 服务测试 recovery 后记录和 Journal 均收敛，重复提交维持单条命令语义。
- abort 检查 Agent `command_receipts`；有权威 receipt 后禁止回滚。跨 Repository 操作是逐步可恢复，不宣称原子事务。

## 重放策略

| 操作 | 自动恢复/重放 |
|---|---|
| 带稳定幂等键、已知输入的本地 Agent 扩展记录/正式 Tool 命令 | 可用 Journal 和 receipt 向前恢复；create Tool 继续使用正式 Service 幂等键 |
| 显示 succeeded 的 Tool Invocation | 复用已持久化结果，不再次调用 |
| Tool pending / outcome_unknown | 禁止自动重放；检查正式数据与回执后人工决定 |
| TokenBox 调用 pending / timeout / outcome_unknown | 永不自动重放，避免供应商重复计费 |
| Provider 明确返回失败（如 HTTP 400） | 记录为 failed；只有用户显式继续才创建新 Invocation/尝试 ID |
| Revision conflict | 保留已有记录；重新读取最新 revision 后由上层显式重做，不绕过 revision 检查 |

## 刷新与并发

- 刷新发现模型 pending 时写为 outcome_unknown，不发送第二个模型请求；TokenBox Run 刷新后展示恢复状态，由用户明确操作。
- Agent 每个步骤边界读取 TaskRun；暂停、审核等待、取消和终结状态停止推进。
- 正式 Repository 继续依靠项目锁/浏览器锁、WriteGuard、revision 与幂等 receipt；两个标签不会把正式数据覆盖成原子事务假象。
- P08 的 receipt 中断/恢复为 Service Graph 测试证据。双标签与刷新另有既有 E1 Chrome 浏览器回归；真实 TokenBox 模型刷新竞态没有被重复触发以避免额外计费。

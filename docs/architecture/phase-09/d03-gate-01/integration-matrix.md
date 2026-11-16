# 五条业务链路与集成验证

使用独立 PostgreSQL、私有对象前缀、合成项目及明确授权。按同一项目的 ID 链证明闭环。不同 Fixture 的通过不能拼接成一次真实 Plan → Asset 运行。

| 链路 | 现有证据 | 下一轮验证及通过条件 |
|---|---|---|
| A Plan → Workflow | **Fixture Verified**。[单任务](../../../../scripts/d03-b-task-execution.test.mjs)、[批次](../../../../scripts/d03-c-batches.test.mjs) 固定版本、人工前置、重启与 SIGKILL。 | 同一 Plan/Task/Workflow 固定版本和绑定输入；确认有期限且绑定 Actor。预检后撤权或归档必须拒绝；并发和重放保持单 Run；不确定结果禁止重派。暂停/取消提交后不新增 Run。 |
| B Agent → Proposal → Draft → Revision | **Fixture Verified**。[E01](../../../../scripts/d03-e01-context.test.mjs)、[E02](../../../../scripts/d03-e02-proposal.test.mjs)、[E03](../../../../scripts/d03-e03-proposals.test.mjs)、[E04](../../../../scripts/d03-e04-decisions.test.mjs)、[E05](../../../../scripts/d03-e05-lineage.test.mjs)。 | 串联固定上下文、失败 JSON、注入文字、超时、提交确认丢失、草稿编辑和显式发布；ID 可查、旧快照不改、无额外 Run 或资产。真实 Provider 独立获批后验证。 |
| C Canvas → Workflow → Output | **Fixture Verified**；[D2 历史单 Text](../d2-final-development-acceptance.md) 为限定 **Integration Verified**。 | 同一个 Run 断言固定输入、节点身份、乱序回写、目标删除/恢复、冲突和跨账号回读；再做一次获批真实 Text。源和目标、完整输出和调用账本一致。 |
| D Output → AssetVersion | Text 历史限定 **Integration Verified**，图片 **Blocked**。[D03-D](../../../../scripts/d03-d-results.test.mjs)、[Text 交接](../c03-text-fake-acceptance.md)、[P0-02](../p0-02-l1-personal-acceptance.md)。 | 候选聚合、主备清空、已有引用、软删除竞争。选择不创建资产；显式 Promotion 鉴权和收据；版本不可变、源字节与 SHA 一致。图片单独保留门禁。 |
| E Agent → Workflow → Asset | **Deferred**。Agent 的 workflow.query 仅提供元数据，D03 人工入口独立。 | 依赖图：受限建议 → 人工确认 → Preflight → 受控 Run → 已提交 Output → 人工 Promotion。先验证 A～D 人工闭环，经独立审批再讨论工具范围。 |

每轮登记 SHA、环境、命令、角色、Invocation 数量和状态、项目与 Revision、故障注入点、回读、失败和跳过。恢复至少包括 COMMIT 前、COMMIT 后响应丢失、Worker SIGKILL、对象 PUT 后数据库失败及结果未知。证据索引见 [验收报告](acceptance-report.md)。

```mermaid
flowchart LR
  Agent[受限 Agent 建议] --> Confirm[人工确认和范围校验]
  Confirm --> Preflight[固定版本与输入 Preflight]
  Preflight --> Run[受控 Workflow Run 和派发账本]
  Run --> Output[已提交且可读的 Output]
  Output --> Promote[独立人工 Promotion]
  Promote --> Asset[不可变 AssetVersion]
```

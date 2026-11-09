# Real Tool Execution 报告

## 真实 Chrome 证据

- 浏览器：Chrome 扩展连接的 Chrome，独立页面 `http://localhost:5174/#creative`。
- 项目：`project-ce441898-338f-4d49-b05b-baeee981427f`（隔离测试项目）。
- Task：`task-ecd11a8c-4b39-4c91-8e85-c7cae8e33e2d`。
- TaskRun：`task_run-3dc1c966-d228-443a-a400-6b91c0f3211e`。
- 执行模式：TokenBox；不是 Mock Run。
- 状态：TaskRun succeeded；两个正式 TaskStep succeeded。

| 次序 | Tool | Invocation ID | 真实结果 | 状态 |
|---:|---|---|---|---|
| 1 | `project_context.get` | `agent_invocation-f1042f51-9245-4744-980a-db0ac4311acb` | 返回项目 ID、名称、上下文、风格与约束；项目 ID 与当前作用域一致 | succeeded |
| 2 | `asset.list` | `agent_invocation-73c14a76-8b45-4778-852b-20320213a152` | 返回空资产数组 `[]`；本轮此前无资产，空集合是实际结果 | succeeded |

第一项 Tool 结果被放入第二次真实 TokenBox 决策上下文。模型基于真实项目 ID/上下文选出 `asset.list`，Registry 再校验空参数，然后正式 Asset Service 查询。第二项结果与计划的空列表完成条件一致，TaskRun 收敛为 succeeded。对应模型请求和用量见 `model-invocation-report.md`。

## 安全边界

- 模型没有 Repository 或数据库写入口；所有 Tool 经 `createToolRegistry` 和正式项目服务执行。
- 此真实 run 仅包含只读查询，没有创建/修改画布、资产或正式用户数据。
- Canvas Text Create 和 Asset Specification Create 的写入/项目隔离通过 P08 Service Graph 测试覆盖；Provider 在这些自动测试中为确定性替身。
- 一次先前 `canvas.list` 为空后计划的写入没有被继续；该旧 Task 已取消。真实验收改用两项只读 Tool，避免捏造不存在的 Canvas ID。

# P09-D｜AI 模型调用基础安全控制验收报告

2026-11-16 · **基于 main `a215657` 的本地拆分候选，五项隔离 Fixture 验收通过，等待产品确认。** 真实图片 Promotion 保持 **Blocked**。

[验收矩阵](acceptance-matrix.md#p09-dai-模型调用基础安全控制)

| 验收项 | 隔离 Fixture 结果 |
| --- | --- |
| P09-D-01 总开关 | 通过。关闭或配置无效时，Canvas 去背景、Agent 规划、已入队 Game Director 和 Workflow 文本／图片均未触达 Provider 替身。正式 HTTP 的旧 `/api/ai` 路径返回 404。开启后经正常入口验证有效派发。 |
| P09-D-02 幂等与未知 | 通过。Canvas 相同键的并发请求只派发一次，同键不同版本返回冲突，原键成功重放。同一图层和画布版本换键仍不能重复派发。注入 Provider 超时、Canvas 提交回滚、成功 COMMIT 的回执丢失、Agent 流截断和 Workflow 上游 502。重启 HTTP Server 后，未决请求仍被挡住。已提交的 Canvas 结果从原回执读取。Workflow Worker 接管仅恢复已持久化的结果，未决派发保留 `outcome_unknown`。 |
| P09-D-03 基础并发 | 通过。测试上限为 1。Canvas 请求占用槽位时，Agent 规划、Game Director 和 Workflow 请求均未触达 Provider 替身，在途峰值为 1。完成或取消后可发起新操作。Workflow 累计次数上限统计排除总开关和并发拒绝，保留 main 的同 Run 止重规则。 |
| P09-D-04 调用日志 | 通过。核对 Canvas 去背景、Workflow 文本／图片、Agent 规划／后续步骤／图像工具及 Game Director 规划／图像／回复的结构化日志。来源、模型、执行状态和已知用量可追溯，缺失用量为空。日志无凭据或完整请求与响应正文。Agent 与 Workflow 复用 Invocation。Canvas 无 Task 关联，使用现有 Operation Journal 留存调用元数据，成功结果由独立 Command Receipt 在同一事务保存。 |
| P09-D-05 现有权限 | 通过。未登录返回 401，跨项目和撤权后的直接访问被拒绝。已入队的 Agent 与 Workflow 在撤权后零派发，合法操作和既有历史读取通过。 |

## 验证记录

- [P09-D 专项 Fixture](../../../scripts/p09-d-model-safety.test.mjs) 通过 6 项，含父用例和五个验收子项，零失败、零跳过。使用独立 Linux 容器、新 PostgreSQL、私有 cgroup v2、回环对象存储替身及注入的 Provider 传输。容器网络仅有回环。Fixture 图片在缺少独立 Promotion Worker 时返回 `MEDIA_WORKER_UNAVAILABLE`，未写入 AssetVersion。
- main 基线和本候选分别通过 31 项适用回归，零失败、零跳过。本候选另通过 1 项独立 PostgreSQL／RustFS 图像工具回归。完整工作区恢复副本通过原 36 项。原套件新增的参考图、多图与生成节点政策测试依赖 D01 工作区功能。本候选保留 main 的同类模型同一 Run 止重规则。
- `npm run typecheck`、`npm run lint`、`npm run build` 和 `git diff --check` 通过。只在隔离 Fixture 数据库装载既有 schema。未调用真实模型，未执行生产迁移、部署或 Git 提交。

## 实施边界

服务端总开关为 `FORGE_AI_ENABLED`，默认关闭。仅显式配置为 `true` 才可派发。`FORGE_AI_MAX_CONCURRENT` 默认 4，要求正整数，同一个 Server 进程内的 HTTP 和 Worker 共用。配置错误关闭派发。多实例共享限额和生产容量属于后续准入。

Canvas 去背景先持久化操作认领，再派发。明确尚未派发的拒绝允许重新提交。服务中断留下的未决记录会继续挡住原操作。若图片已返回但本地事务未持久化结果，原操作冻结并返回未知状态。现有持久化回执可本地重放。

用户权限分级、账户余额和钱包、余额扣减、积分计费、充值、套餐和会员权益以及用户级预算均在当前范围之外。真实模型资格、图片 Promotion 和生产部署分别走后续门禁。

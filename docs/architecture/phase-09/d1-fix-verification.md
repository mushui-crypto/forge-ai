# D1 验收阻断修复与补充验证

> 2026-11-13 非媒体补证：新增专项 43/43，指纹差异已精确归因；见 [非媒体收敛记录](d1-nonmedia-convergence.md)。本文修复候选及历史命令结果不改写，媒体/部署/完整回归缺口仍有效。后续不继续环境探索；D1 保持 Implementation Complete / Acceptance Blocked。

日期：2026-11-13（Asia/Shanghai）。状态：**Implementation Complete / Acceptance Blocked**。本轮是修复候选，不是产品批准。C02-04/E1/D2 未启动，未修改 Approved ADR/Graph Contract/SQL019，未提交、推送或合并。

## 四项修复

| 编号 | 根因 / 改动 | 当前结论 |
| --- | --- | --- |
| FIX-01 | finalize/recover 将 frozen 排除在保护外；恢复所有权原先到 commit 才获取。现在 frozen + frozen manifest + durable payload 保留候选资格；读取前领取 owner/token/epoch，发布时再次验证原 Attempt token 和当前 Job/recovery lease；基础设施失败进入 recovery_blocked，原 Attempt 保持 running。缺持久证据的未知 dispatch 不重放 | PG 状态保护、修复后 inline 成功、双 Worker、迟到写入、取消、真实对象 GET 故障注入通过；完整媒体故障后成功、媒体多进程崩溃恢复仍 Blocked |
| FIX-02 | 第三个 decoder 直接报 output_validation，且发生在冻结前。新增两并发、八等待、最长 30 秒的准入队列；溢出/等待超时为 transient，取消为 cancelled。Scheduler 在 begin/execute 前等容量；媒体先冻结并 PUT，后完整解码，解码资源失败可保留 durable 候选 | 并发 3/10、队列超限、等待超时、取消、permit 释放实际通过；这不是 3/10 路真实图片解码通过，后者依赖部署门禁 |
| FIX-03 | RSS 监控失败被忽略，JS heap 不限制 native。加入强制 Linux cgroup v2 门禁：验证真实 cgroup v2 文件系统后配置 memory.max=256 MiB、swap=0、oom.group=1、pids.max=32，逐项读回后将 decoder PID 加入 cgroup；硬隔离及首次 RSS 探测成功前不发送图片字节。监控失败终止 decoder；无隔离配置拒绝媒体 dispatch | 当前 darwin/arm64：ps 可用，硬隔离不可用，媒体 Disabled。安全关闭路径 Passed；Linux 分支与真实峰值/故障资格验证 Not Run，DP-02 Blocked。不可通过设置布尔开关绕过 |
| FIX-04 | Run 使用 Project 暂存总量。新增独立 Run reserved 与 Project staged 统计，同事务项目 advisory lock 序列化检查及预留 | 实际 PG：跨 Run 误算旧表达式 550/500 复现、修复后通过、多项目隔离、等值边界、超界、竞争仅一方通过、取消释放 Run 额度，通过 |

修复前的并发拒绝及监控失败放行记录见 [fix-before.json](d1-evidence/fix-before.json)。原 frozen 终态错误使用旧 SQL 谓词在隔离 PG 的 rollback-only 事务中复现；未修改终态后再恢复。测试的初期夹具错误与首次启用 fail-closed 后旧媒体用例失败日志保留，不计通过。

## 代码与接口

- Worker：`state.ts` / `scheduler.ts` / `output-recovery.ts`，原队列、Snapshot、Attempt 与 Runtime 不变；增加内部 claim/verify/renew 恢复原语，无新的公开 NodeRun 终态。
- 媒体：`media-admission.ts` / `media-isolation.ts` / `media.ts` / `output-staging.ts`。新增服务端 `FORGE_OUTPUT_CGROUP_ROOT`；只支持配置真实委派的 Linux cgroup v2 子树，当前未开放媒体。
- 配额：`output-quota.ts`。无新数据库迁移，021/SQL019 原文不变。本轮没有新 API 字段或路由。
- 来源：`outputs.ts` 从实际 data edge 的已提交上游 batch 继承 Simulation，发布使用 operation 上可信派生的来源；server-tool 加工 Fake 数据仍为 Simulation，不创建 Invocation。
- 清理：`output-cleanup.ts` 在所有根检查通过后才整体标 pending；物理 DELETE 前再检查引用根和 pending 状态；每个对象 DELETE 成功前后故障均保留 operation 的 staging 列表供幂等重试；所有删除确认后才清空列表并标 metadata deleted。

## 事务与锁顺序

1. 正常暂存：Job `FOR UPDATE` → 项目 advisory lock → 配额查询 → operation 冻结/预留，同一 PG 事务；网络 PUT/GET/解码在事务外。
2. 恢复 claim：当前 Job `FOR UPDATE` → operation CAS，匹配原 running Attempt token，记录当前 owner/token/epoch/expiry；事务外读取校验。heartbeat 只延长匹配当前 Job 的恢复 lease。
3. 发布：当前 Job → Execution → 授权/Attempt/operation → batch/slots/Material/receipt → Attempt/NodeRun/Execution 保存，同一短 PG 事务。恢复路径要求有效 recovery owner/token/expiry；旧 Worker 仅能查询已提交收据，不得修改或换 payload。
4. 清理：retained operation → Material 按 materialId 排序锁定 → 引用根/待恢复操作检查 → 全体 deletion_pending；释放事务后逐对象再检查、DELETE；最终 operation → 排序 Material 锁，标 deleted 并清 staging。正常 pin 锁 Material 并拒绝 deletion_pending/deleted；没有 metadata 的 orphan 无法 pin。

## 配额定义

- committed：workflow_output_slots 的不可变 byte_length，Run 仅本 execution，Project 为全项目。
- reserved：当前 Run 非 published/retained operation 的 durable staging_payload.media；冻结与预留同事务，不存在未记账的预留窗口。
- Project staged：整个项目所有非 published 的暂存字节，包含 retained。运行中保留、恢复阻断、取消后的物理暂存均占项目容量。
- publish 同事务把 reserved/staged 转为 committed，快照只看到转换前或后；取消释放 Run 预留，但 retained 仍占项目 staged/物理容量，清理完成后才释放项目暂存。七天不适用于 committed。
- 同项目检查与预留使用同一 advisory lock；不同项目不会混算。物理容量/备份/多项目总容量资格仍需目标部署确认。

## DP 逐项状态

Passed 只标实际通过子项；整行有缺口时仍 Blocked 或 Not Run。机器结果见 [regression-results.json](d1-evidence/regression-results.json)，测试命令 `node --experimental-strip-types --test scripts/p09-d1-fixes.test.mjs`。

| 门禁 | 实际证据 | 剩余 / 总体状态 |
| --- | --- | --- |
| DP-01 | 真实 PG 同键同内容回查、异内容竞争拒绝、唯一 batch；Legacy Reader 前后历史行逐字段一致。既有 Scheduler multiple 回归 | 新旧部署 Reader 切换/回滚兼容尚未端到端验证：Not Run；已列子项 Passed |
| DP-02 | 配额 PG 边界及竞争；无硬隔离时 fail-closed；真实 RustFS 对象键 PUT/GET | 真实解码并发、峰值/OOM、监控失败/超时/不可执行、完整 PNG/JPEG 及部署容量资格：Blocked。原媒体用例明确 skip，计 Not Run，不能算通过 |
| DP-03 | PG trigger 在第一个槽 INSERT 后持锁，三个并发只读快照均为空，提交后同一 batch 两槽完整可见；同键异内容只保留一 batch；真实 S3 两个不同内容竞争同 key 恰一 PUT 成功、GET 匹配赢家 | 本轮列明子项 Passed；媒体端到端仍受 DP-02 门禁约束 |
| DP-04 | 原 frozen 谓词导致终态的 rollback-only 复现；修复后 frozen → blocked 保持 running → 授权恢复 inline 成功，Executor 次数不增加；双 Worker、迟到 payload 拒绝；真实私有 PNG 对象 + 注入 GET 错误保持可恢复，修复操作后取消无需执行 | GET 错误是显式故障注入，不能冒充存储进程实际断网。真实 Worker SIGKILL/PG/COMMIT 回归范围为 inline，完整 frozen 媒体成功恢复、多进程媒体故障链：Blocked |
| DP-05 | 新 HTTP summary/content Owner/Editor/Admin/Viewer 矩阵；summary 不含正文；随机 output ID、跨项目 summary/content IDOR、跨项目游标、Session logout 后及用户停用后 401、staging 不可见；PG 锁控制请求与撤权竞争，撤权后拒绝 | 已列子项 Passed；已列新增 HTTP 范围 Passed；媒体 GET 期间撤权仍受 DP-02 门禁阻断，不能由 inline 并发读取替代 |
| DP-06 | local-mock → server-tool 实际 DAG 的两个 batch/安全 HTTP slots 都 simulation=true，DTO 无私有 key/token/staging/Invocation，伪造 simulation/source 的 HTTP 启动请求被 400 拒绝 | 已列子项 Passed；资产输入来源完整矩阵 Not Run；Version 来源承接继续为 C02-04 范围 |
| DP-07 | deletion_pending 后真实 StorageService.linkVersion 拒绝；独立 cleanup 子进程在 DELETE 前/后分别真实 OS SIGKILL，均保留 durable 操作，重试完成；未满七天拒绝；recovery_blocked 自身不清理，引用该对象的待恢复操作阻止清理；取消/发布串行化回归 | 已列子项 Passed；pin 先赢时引用根保留字节也已通过；已提交媒体损坏后的完整新消费者链路与所有引用根逐类竞争 Not Run/Blocked。清理测试为真实 OS crash，媒体 GET 错误仍为显式注入 |
| DP-08 | 源码边界保持 D1 不创建 AssetVersion、不填普通 Material 到 outputRefs；修复测试中的 asset/version 只是既有 Storage pin 夹具，不是新 promotion 功能 | D1 全门禁及两轮完整回归未达标：Blocked。不得因此启动 C02-04 |

## 回归与未关闭门禁

当前机器报告记录当前代码指纹、实际命令、Passed/Failed/Blocked、跳过数和仓库内日志。连续两轮完整验收为 **Not Run**：按用户指定顺序，须先关闭 DP-02 等阻断，不能带跳过拼接为全通过。修复前的两轮记录已归档，不能用其指纹替代本候选。

本轮尚不具备重新提交 D1 完整验收的条件。需要在目标 Linux Worker 提供真实委派的 cgroup v2 环境，完成内存隔离分支及监控/OOM/峰值验证，恢复真实媒体验收，再完成表中缺失故障矩阵，最后在同一代码版本执行两轮完整回归。无需改变 Approved ADR 或 SQL019；没有提交新的契约差异请求。

## 本候选最终工程检查

代码 SHA-256：`5c5094d830966320de66b9abcbff28b043c67435e452a463f9d1ddce0a7a5c35`；检查前后重新计算一致。专项 17/17；全量 513 项中 511 Passed、2 项因媒体隔离门禁跳过（Blocked/Not Run）；PG 278/278；R2 25/25；R3 29/29。Typecheck、Lint、Build、git diff --check 均退出 0。跨命令重叠测试不相加为唯一用例数。另检查本轮 Runtime 未跟踪文件的 whitespace、七份文档本地链接，均无错误。

这是一轮带明确阻断的工程检查，不是两轮完整验收。原媒体用例首次在 fail-closed 后实际失败的日志已保留，随后改为显式跳过，不将其转为 Passed。

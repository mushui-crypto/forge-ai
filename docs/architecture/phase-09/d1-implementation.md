# D1 实施记录

> **现行状态（2026-11-13）：** D1 **Development Acceptance：Accepted / Closed**。范围决策及证据见 [最终开发复核](d1-final-development-review.md)。生产门禁独立。以下为历史实施与验证记录。

> **最终开发复核：** 兼容 Reader 专项已通过，引用保护复用既有证据。开发范围仍待收口，生产 P0-02 独立跟踪。见 [剩余证据与 C03 入口](d1-final-development-review.md)。

> **当前依赖（2026-11-13）：** D1 **Implementation Complete，整包未关闭**；非媒体适用项保留通过，剩余开发验收可独立收口。C02-04B 已开发关闭，P0-02 不再阻断 D1 开发。D1 自身适用验收及媒体 fail-closed 继续执行，生产启用须通过相应安全门禁。下方为历史实施和验证快照。见 [当前实施计划](implementation-plan.md)。

## 2026-11-13｜非媒体证据补充，阶段状态不变

指纹差异已通过排除四份后增环境验证文件精确重建历史 hash；新增 JSON/Text/Boolean 专项 43/43，通过提交、HTTP 回读、已知结果恢复、multiple 与容量边界。详见 [非媒体收敛记录](d1-nonmedia-convergence.md) 和 [独立机器证据](d1-evidence/nonmedia-results.json)。本轮未改 Runtime/依赖/迁移、未执行媒体或完整回归。D1 保持 **Implementation Complete / Acceptance Blocked**，媒体 fail-closed；C02-04 仍 Blocked，仅形成 [接口与事务待审方案](c02-04-technical-review.md)。下方历史测试记录保持原文。

## 2026-11-13｜D1 验收阻断修复候选

当前状态：**Implementation Complete / Acceptance Blocked**。本轮完成安全修复及部分补证，不自行批准 D1。下方较早的 Pending Product Acceptance、绿色回归和 Planned / Not Run 均为历史检查点；本版本以 [修复记录](d1-fix-verification.md)、[当前机器证据](d1-evidence/regression-results.json) 为准。

当前 Worker 在 macOS；没有可验证的原生解码内存硬隔离，媒体保持关闭。Linux cgroup v2 分支已加入能力门禁，但尚未在目标部署完成峰值、OOM、监控故障与超时资格验证。DP-02 / 媒体 DP-04 仍 Blocked，两轮完整回归 Not Run；旧版本的两轮通过归档为 [修复前记录](d1-evidence/regression-before-fixes.json)，不能沿用。

C02-04、E1、D2 未启动；Approved ADR、Graph Contract、SQL019 未修改。没有提交、推送或合并。

实施授权日期：2026-11-12；本轮工程检查完成日期：2026-11-13（Asia/Shanghai）。状态：Implemented / Pending Product Acceptance。

产品已授权 D1-01～05 和 GD-02 类型化提交原则；C02-04/E1/D2 未启动。Approved ADR P09-03/04/05 及 SQL019 保持原文。

## 当前变更

- `021_workflow_output_persistence.sql`：追加 operation/batch/slot、来源验证、唯一约束、manifest 冻结及 committed 记录不可变保护。
- `workflow-runtime/outputs.ts`：确定性摘要、inline 输出合同/容量检查、原子发布、Legacy Attempt Reader 原语。
- `state.ts`：dispatch 同事务建立 operation；成功提交同事务发布 batch/slots/Attempt/NodeRun，并重新检查执行者授权。
- `scheduler.ts`：Executor 使用 dispatch 时持久化的稳定 operationId。
- `scripts/p09-d1-output.test.mjs`：创建独立本地测试数据库应用迁移并运行既有 Scheduler PG 回归，结束后删除本次数据库。

## 已执行验证

下列初次 inline 记录保留为历史；后续实施及最终回归见文末，不将初次结果当作完整 D1 结果。

Typecheck、Lint、Build 通过（初始 inline 接入版本）。独立 PG 专项 2/2 通过，其中子进程 Scheduler 回归 47/47、失败/跳过均 0。此结果仅证明当前 inline 基础与既有回归；不代表 DP-01～08 通过。

首次隔离入口未屏蔽已有夹具的环境文件加载，随后又发现 Node test 子进程继承测试上下文导致不执行用例。已修复隔离入口并重新执行，最终通过的轮次明确验证独立数据库存在非空 batch。失败轮次保留为失败，不计通过。共享本地测试库可能已应用 021；未连接生产库。

## 初次 inline 交付时尚未完成（历史）

- 独立持久 staging/frozen manifest 与崩溃恢复；当前 inline freeze/publication 位于同一提交事务。
- output journal/receipt、跨 Worker recovery ownership、原 token + 当前 lease 联合恢复 CAS。
- PNG/JPEG 完整解码、稳定对象 GET/PUT、项目/Run 配额部署验证。
- Simulation lineage、受控 HTTP 输出读取、availability、Material pin 与七天 cleanup。
- DP-01～08 专项、Worker 崩溃注入、私有对象存储验证及两轮完整回归。

媒体能力尚未开放；save-asset/AssetVersion 创建未实现。当前没有新增 HTTP 输出接口。C02-04 继续 Blocked，D1 不申请验收。

## 后续实施（2026-11-12）

已接入独立 durable inline/media staging 与 manifest 冻结，发布后清除暂存正文，Attempt.outputs 保留正文权威。追加迁移仍只有 021，没有修改 SQL019 或其他既有迁移。

新增 `output-staging.ts`、`media.ts`、`image-decode.mjs`、`output-reader.ts`、`output-cleanup.ts`、`output-recovery.ts`；更新 Runtime 的 Executor/State/Scheduler、Storage provider/service、业务路由、环境配置示例和专项/回归入口。sharp 是本次新增的服务端 PNG/JPEG 完整解码依赖，运行在独立进程，关闭解码缓存、并发为一，父进程限制最多两个解码进程、每进程 256 MiB RSS 及 10 秒墙钟超时。RSS 监测依赖部署系统的 `ps`；采样不是内核硬内存隔离，生产容器仍需资源限制。

媒体配置门禁：`FORGE_OUTPUT_RUN_MEDIA_BYTES=524288000`、`FORGE_OUTPUT_PROJECT_MEDIA_BYTES=5368709120`、`FORGE_OUTPUT_PROJECT_STAGING_BYTES=524288000`。任一缺失/非法时，Scheduler 在 dispatch 前拒绝媒体能力。配额预留按项目 PG advisory lock 串行，已提交字节和未完成暂存共同核算。当前机器约 26 GiB 可用，单项目 5 GiB 与单 Run 500 MiB 的本地验证可行；未将该检查声称为多个生产项目的容量保障，实际部署需明确可用空间、项目数量和备份占用。

读取接口：`GET /api/v1/projects/:projectId/workflows/executions/:executionId/outputs` 返回成功 Attempt 的稳定 slots 摘要，默认每页 20、最多 50，cursor 绑定项目和 Run；`GET .../outputs/:outputId/content` 由 Owner/Editor 受控读取正文，媒体重新 GET/hash/解码后返回 base64；Admin/Viewer 只接收安全摘要。Legacy 成功 Attempt 不回填。

恢复沿用既有 Worker：lease 过期时先分流 frozen/staged 证据，新 Worker 完整重读媒体后以原 Attempt token 和当前 Job lease 提交同一 Attempt。未暂存响应继续 unknown，历史 outcome_unknown 不复活。已知本地提交受阻保留 running Attempt 和 recovery_blocked；内部 `queueKnownOutputRecovery` 只允许项目 Owner 在修复基础设施后重排已知本地提交。取消与发布共用 Job 锁；输出发布收据在同一 PG 事务写入 command_receipts。SQL COMMIT 响应丢失后先查 batch/Attempt 摘要。

Material 引用根为 workflow_output；既有删除路径会拒绝有根对象。显式 `cleanupRetainedOutput` 仅处理满七天的 retained 操作，重查 Material、输出/版本/导出/tombstone/未决操作引用，标记 deletion_pending 后执行对象删除，最后释放暂存配额。没有新增清理 Runtime/定时任务。Simulation 从受信 Registry capability 写入 operation/batch/slot/Material.mock；通用旧资产关联路径拒绝 Simulation Material，防止来源被写为 mock:false；C02-04 的版本化保存仍未启动。

## 最终验收结果

最终两轮回归入口为 `node scripts/p09-d1-regression.mjs`，记录见 [回归结果](d1-evidence/regression-results.json)。每轮包括 D1、全量测试、PostgreSQL、C01/G01/C02-01/G02/C02-02/C02-03、R1～R4、Typecheck/Lint/Build/diff。嵌套测试数量以最外层最终汇总为准，命令间重叠用例不相加为唯一用例数。

修复过程中出现过：旧 R1 迁移总数硬编码 20；旧 R2/R3 将已持久暂存但最终提交前崩溃仍预期 unknown。已按 D1 语义更新这部分预期，并新增未暂存响应的 unknown 检查点。失败轮次不计最终通过；代码变化期间的中间轮次不作为最终版本的连续两轮证据。

独立专项已执行真实 PostgreSQL/RustFS PNG/JPEG PUT/GET、双端口提交、两个 Worker 恢复竞争、原 token/manifest 不变、Executor 计数不增加、旧 Worker 拒绝、取消保留、七天清理、已提交输出不清理、内容权限/撤权/跨项目及对象丢失阻断。单独边界检查已拒绝 40,008,000 像素、16,385 px 最长边、50 MiB+1 字节及配额配置缺失。

超时故障注入：通过父 PID 精确识别本次测试启动的 decoder 子进程并 SIGSTOP，父进程在 10,014 ms 拒绝解码并终止子进程；未向共享 Worker 或其他进程发送信号。

最终同一代码指纹 `d04850fb515a8f00db53edd9400ad7a1ca0b1509a541d202298eba19c28bc2ec` 的连续两轮、每轮 16 项检查全部退出 0。测试命令的失败/跳过/取消均为 0；没有把不同版本的中间成功拼接为最终两轮。D1 进入产品验收，未自行标为 Approved/Closed；C02-04/E1/D2 未启动，未提交/推送/合并。

| 检查 | 第一轮 | 第二轮 |
| --- | --- | --- |
| D1 专项（内部另执行 Scheduler 49 项） | 4/4 | 4/4 |
| 全量测试 | 496/496 | 496/496 |
| PostgreSQL | 278/278 | 278/278 |
| C01 / G01 / C02-01-G02 / C02-02 / C02-03 | 5 / 18 / 18 / 11 / 28，全通过 | 同左，全通过 |
| R1 / R2 / R3 / R4 | 21 / 25 / 29 / 1，全通过 | 同左，全通过 |
| Typecheck / Lint / Build / diff | 全部退出 0 | 全部退出 0 |

补充迁移故障实验：独立数据库先应用 001～020，再在一个 PG 事务内执行 021 并注入 SQL 错误；确认输出表完全回滚、ledger 保持 20 条；随后正式 migrate 成功，ledger 为 21 条。实验结束已删除本次独立数据库。没有连接生产数据库。

## DP-01～08 证据索引

| 门禁 | 已执行证据 / 断言 | 范围边界 |
| --- | --- | --- |
| DP-01 | D1 PG 专项：稳定 operation/batch/slots、多端口；恢复前后 frozen manifest 相等、原 Attempt token 不变；只读 Legacy 实验确认历史 Attempt 不变；确定性摘要向量 | 不回填旧记录，不迁移 Local v2 |
| DP-02 | 真 PNG/JPEG 经独立进程完整解码和 RustFS GET；截断/伪 SVG/超长边拒绝；40,008,000 px、50 MiB+1、缺配置门禁及 SIGSTOP 超时实验 | RSS 为采样式限制；未声称内核硬内存隔离或生产图片容量认证 |
| DP-03 | PG 同事务 batch/slots/Attempt/NodeRun；唯一约束；D1 双 Worker 竞争单一提交；R2 五轮抢 lease、旧 fencing 写拒绝；原响应查账 | 没有外部供应商 exactly-once 声明 |
| DP-04 | D1 媒体暂存换主后零新增 Executor 调用；R2 OS SIGKILL 分别覆盖未暂存/已暂存/提交后；R3 PG 断连/COMMIT 确认丢失均恢复同一结果 | 仅恢复完整持久证据；未知外部结果不自动重放 |
| DP-05 | D1 内容读取 Owner、Viewer、撤权、跨项目与对象丢失检查；C02-03 四角色/跨项目/敏感输出回归 | 无新增 UI；未执行新的 Chrome 专项，不计为浏览器验收 |
| DP-06 | PNG/JPEG Material.mock=true，来源从固定 Registry capability 派生；普通资产 linkVersion 拒绝 Simulation；既有 C02-03 无模型调用/无版本提交断言 | 未创建真实 Invocation/model/usage；Version 的来源承接仍由 C02-04 验收 |
| DP-07 | D1 取消保留暂存、七天宽限前拒删/届满删除、published 始终拒删；R2 取消/恢复竞争及未知分支阻断；内容丢失不改历史 | 清理为显式内部维护函数；没有自动定时清理器 |
| DP-08 | 本轮不创建 AssetVersion；普通媒体双端口发布后成功；现有 refs 保持空；GD-02 类型化原则按产品授权执行 | save-asset 与 promotion 端到端为 C02-04 范围，未执行、不计 D1 通过项 |

这张表说明实际证据与适用范围；连续两轮工程检查已完成，产品验收仍待确认。没有将未执行的 C02-04/Chrome/真实 AI 测试标为通过。

## 本轮文件清单

- 追加迁移：`server/src/persistence/migrations/021_workflow_output_persistence.sql`。
- Runtime：`server/src/modules/workflow-runtime/{outputs,output-staging,output-reader,output-cleanup,output-recovery,media,executor,state,scheduler}.ts`、`image-decode.mjs`。
- 集成：`server/src/api/business-router.ts`、`server/src/modules/storage/{provider,service}.ts`、`.env.example`、`package.json`（只增加 sharp 依赖，保留已有脚本）、`package-lock.json`。
- 验证：`scripts/p09-d1-output.test.mjs`、`scripts/p09-d1-regression.mjs`、`scripts/p09-b04-scheduler.test.mjs`、`scripts/p09-b05-r1-http-e2e.test.mjs`、`scripts/p09-b05-r2-multi-worker-recovery.mjs`、`scripts/p09-b05-r3-infrastructure-recovery.mjs`、`scripts/lib/p09-b05-r2-hooks.mjs`。
- 文档：本文件、D1/GD-02 技术稿授权补充、治理收敛、验收矩阵、风险记录及 `d1-evidence/regression-results.json`。

## C02-04 进入条件与保留风险

产品先验收本次 D1 证据及上述运行限制，再按 GD-02 审定 C02-04 的 tx-bound promotion、Simulation Version 来源、固定 Version/Node Success 同事务及分事务备选的故障处理，之后才能授权资产实现。D1 不创建 AssetVersion，未实现 save-asset、Canvas 结果投影或事后另存 UI。

保留风险：RSS 采样不能替代生产容器硬内存隔离；单项目 5 GiB 的逻辑配额不能替代多项目物理容量/备份预算；媒体并发解码上限为两个进程；base64 内容响应会增加传输体积；恢复/清理由内部显式运维函数调用，未实现生产运维 UI、自动清理调度器或真实供应商对账。这些均未被两轮 Fake 工程回归声明为生产保障通过。

# DP-06｜固定 AssetVersion 输入的 Simulation 继承修复

日期：2026-11-13（Asia/Shanghai）。本轮只修固定输入来源的首个丢失点并补回归，不改变 D1/C02-04 门禁，不实施 Promotion。

## 根因与最小改动

修复前在上一轮相同指纹 `c81218003b6e6ca95caf31315210b91ea55c6ed57b1b76accdbc54970d8f176e` 上复现：新增专项 16 通过、2 失败（一个子用例与父项），失败为 mock=true 固定输入的 Operation/Batch/Slot 均得到 false。见 [修复前日志](d1-evidence/dp06-fix-before.log)、[初始文件快照](d1-evidence/dp06-fix-initial.json)。

来源并未在 API 或 Text Executor 中丢失：

1. `WorkflowExecutionApi.create/validateInputs` 从同项目固定 AssetVersion 建立 `contextSnapshot.assets`，其中已有 `version.material.mock`；固定 node/port/assetId/versionId 另存 execution snapshot 的 inputBindings。
2. Scheduler 按固定绑定把 versionId 传给当前节点；State.begin 在既有事务中创建 Attempt 与 OutputOperation。
3. [prepareOutputOperation](../../../server/src/modules/workflow-runtime/outputs.ts) 原来只合并 `capability=local-mock` 与上游 data-edge batch 的 simulation，**漏合并固定输入快照**。后续 Batch/Slot 正确复制了这个错误的 Operation 值，没有另一处覆盖。

[本轮精确增量差异](d1-evidence/dp06-final-change.patch)仅涉及一个业务文件与两个测试/记录文件，未把已有未提交内容算作本轮修改。唯一业务改动位于 `outputs.ts`：创建 Operation 时，从同 Project/Execution 的快照找到**当前节点、实际输入端口及固定 assetId/versionId**，读取其 captured Material.mock；与现有两个来源做 OR 合并；已有来源为 true 时短路，不增加固定输入查询。读取固定上下文，不读取当前 Asset head，也不将整个 Run 中任意 mock 资产传播到无关节点。Batch/Slot 发布、恢复、fencing、事务、角色授权与存储机制沿原路径。

没有将输出端硬设 true，没有改领域结构/SQL、媒体隔离或 Approved ADR。补丁只影响新创建的 OutputOperation：**修复前已经创建的 Operation/已提交历史不会被自动重算或回填**。若存在这类候选，其来源可信性仍需单独核对；不能据此宣称历史数据全部修复或批准消费。

## 回归用例

[原专项](../../../scripts/p09-d1-a-gate.test.mjs) 原断言全部保留，并增加执行上下文 mock 值核对。新增 4 个子用例：

| 固定输入/条件 | Operation / Batch / Slot 预期 |
| --- | --- |
| 原有单输入 mock=false | false / false / false |
| 原有单输入 mock=true | true / true / true |
| 新增 false + false | false / false / false |
| 新增 true + false | true / true / true |
| 新增 false + true | true / true / true |
| 新增同 Run 的 A(false)、B(true)，执行前各 Asset head 改为相反 mock 的新版本 | A 三层 false、B 三层 true，实际输入仍为原固定 versionId |

专项现在 22 项（21 个子用例 + 父项），从原 18 项增加 4 项。原 local-mock/data-edge 来源传播和来源伪造拒绝由既有 `p09-d1-fixes.test.mjs` 重跑覆盖。fixture 使用既有 Repository 创建测试资产快照，不是新 Promotion 实现，也没有调用真实模型。

[记录器](../../../scripts/p09-d1-a-gate-verification.mjs) 仅增加证据文件前缀，以新路径保留本轮结果；不覆盖旧 a-gate 失败证据。Chrome 运行前备份原证据目录，结束后复制 JSON/两张截图再恢复原目录；失败运行未必生成新文件，因此复制品必须结合本轮日志与生成时间核对（见下方第二轮限制）。媒体跳过原因从原日志登记，没有新增 skip 或削弱测试。

## 候选修订与失败记录

第一修复候选 `c7a8aee516ea907aa5049a24fd26c7f7e7c9b9ca4282b13c723f836feeb1a24b` 的 DP-06、全量/PG/Chrome/静态检查两轮均通过，但首轮 R2 为 23/25，第二轮 25/25。失败位于 R2-07 Diamond **SIGKILL 之前**的峰值并发断言：预期 2，实际 1；父项连带失败，并非 fencing/接管计数失败。完整原始结果见 [第一候选双轮](d1-evidence/dp06-fix-results.json)。

该用例用 B 的 100ms 延时期待 B/C 重叠，仅将 C 持在 IPC checkpoint；因此前置条件有时序敏感性。日志不足以断言具体是环境抖动或新查询延迟导致。本轮未改 R2、Scheduler 或恢复断言。随后在同一来源 OR 合并中加入短路，让已有 local-mock/data-edge=true 的路径不执行不必要的新查询；以新指纹重新执行最终两轮，不用第一候选的通过结果拼接。该小调整不改变模拟/真实合并语义，也不声称已经消除所有时序波动。

## 最终同版本两轮结果

<!-- RESULTS -->
**结论：DP-06 修复专项通过；完整回归仍 Blocked，不能宣称两轮全通过。** 最终版本两轮共执行 42 条命令，首轮 21/21 成功，第二轮 20/21 成功，唯一失败为 Chrome。

代码指纹（320 文件）：`eb740cc34bff447667288c1f0faf144be3bac23812bf5515429caf29370010ed`。两轮前后及各命令后指纹一致，`sameVersion=true`、`protectedUnchanged=true`。

时间（2026-11-13，Asia/Shanghai）：第一轮 04:50:47–04:56:29；第二轮 04:56:29–05:01:45。环境：Node v24.18.0、npm 11.16.0、macOS Darwin 25.6.0 arm64、既有本地 PostgreSQL 17.11 / RustFS；隔离测试数据库与 Fake 执行器，无真实付费模型调用。

| 检查 | 第一轮 | 第二轮 |
| --- | --- | --- |
| A 依赖专项（含 DP-06） | 22/22 | 22/22 |
| D1 非媒体 | 43/43 | 43/43 |
| D1 fixes | 17/17 | 17/17 |
| D1 Output | 2 通过、2 原媒体跳过 | 同左 |
| npm test | 576 通过、0 失败、2 原媒体跳过 | 同左 |
| PostgreSQL | 278/278 | 278/278 |
| C01 / G01 / C02-01 / C02-02 / C02-03 | 5 / 18 / 18 / 11 / 28，全通过 | 同左 |
| R1 / R2 / R4 | 21 / 25 / 1，全通过 | 同左 |
| Chrome C02-03 | 23/23 | 已打印 18 项 PASS 后脚本异常，退出码 1 |
| Typecheck / Lint / Build | 全通过 | 全通过 |
| 两个脚本语法检查 / git diff --check | 全通过 | 全通过 |

上述 TAP 测试取消数均为 0。静态检查没有测试数量；Chrome 第二轮未产出完整计数，不将未执行检查算作通过或正式 skip。全量从原期望 572 通过增加至 576，是新增 4 个回归子用例，未删除旧断言。

第二轮 [Chrome 失败日志](d1-evidence/dp06-final-round-2-Chrome-C02-03.log) 在 `scripts/p09-c02-03-browser.mjs:58` 的 Editor 检查失败：`find(...检查执行条件)` 返回 undefined，随后读取 `.disabled` 抛错。前 18 项已输出 PASS；这表明检查当时未找到目标按钮，但现有日志不能判定是页面时序还是应用状态缺陷，也不能据首轮通过宣称没有回归。未修改这个浏览器脚本，未重试拼接通过结果；该项是剩余必要核实点。

**第二轮 Chrome 复制品不作为本轮通过证据。** 失败发生在写入结果 JSON/截图之前，`dp06-final-round-2-Chrome/browser-results.json` 仍是原目录的历史文件（2026-11-12T11:30:27.974Z，与原文件 SHA-256 相同），该目录内截图也不能代表本轮完成。机器主记录正确保留退出码 1、browserChecks=null 和 Blocked；以本轮日志为准，不采用历史 JSON 的通过数。原目录内容已恢复，旧证据未覆盖。
<!-- END_RESULTS -->

命令：`node scripts/p09-d1-a-gate-verification.mjs dp06-final`。详细逐命令起止、退出码、计数、文件 manifest、日志 SHA-256 与环境见 [dp06-final-results.json](d1-evidence/dp06-final-results.json)。范围沿上一轮：新增专项、非媒体 43、既有 D1 修复/Output、全量、PG、C01/G01/C02、R1/R2/R4、Chrome、Typecheck/Lint/Build/语法/diff。重复运行同一测试不累计为独立覆盖数。

## 剩余边界与停止点

- DP-06 固定输入继承修复的证据不等于 D1 整包验收，也不解除 C02-04/C02-04A 的现有门禁。具体 TR、GD-02 差异、非媒体依赖例外和开发授权仍由产品正式确认，本轮不重新评审架构。
- 原有 2 个媒体资格用例继续跳过；硬隔离/媒体真实交付资格仍 Blocked。R3 需新建/重启基础设施，本轮仍 Not Run，不探索 Docker/cgroup/VM。
- Promotion、Text→Material→AssetVersion、媒体资产化、E1/C03/D2、真实 Provider/计费与生产部署均未实施或验证。非媒体测试通过不证明这些能力已完成。
- 未修复或批量回填修复前的 Operation/已提交来源；没有真实业务数据扫描或生产迁移。旧候选处理需另行明确，不能改写 immutable 输出。

完成最小修复与回归记录后停止，等待评审。无提交、推送或合并。

# D1 非媒体证据收敛

## 2026-11-13｜A 门禁最新补证索引

下方 43/43 与旧指纹为历史专项，本轮已重新执行，最新同版双轮、来源/引用补证与 TR 门禁以 [最终报告](c02-04a-development-gate-final-report.md) 和 [机器记录](d1-evidence/a-gate-results.json) 为准。本轮开始318文件重算与下方最终 hash 完全一致；新增必要测试与双轮记录器后重新固定基线，不能拼接旧通过数。

新增逐根/并发引用、重启、终态有效候选与权限断言补齐部分缺口，但固定资产 `mock=true` 输入未继承 Simulation 为实际失败，因此 **A 依赖门禁 Blocked，D1 整包未通过**。产品已原则认可范围收敛，具体契约/进入授权待确认；不修改业务、冻结合同或安全机制。Text Output→Material/AssetVersion 未实施，通用存储 fixture 不代表 Promotion 证据。

日期：2026-11-13（Asia/Shanghai）。D1：**Implementation Complete / Acceptance Blocked**；C02-04：**Blocked**。媒体继续 fail-closed。本轮不关闭 D1，不授予资产实施权限，不继续 Docker/cgroup/Linux VM 探索。

## 指纹差异及覆盖范围

沿用历史 `p09-d1-fix-verification.mjs` 算法：`git ls-files --cached --others --exclude-standard`，原 src/server/scripts/package/vite/tsconfig inclusion filter，路径排序后依次 SHA-256 update(path)、update(raw bytes)。文档/日志不在历史代码指纹范围内。

| 检查点 | 文件数 | SHA-256 |
| --- | --- | --- |
| 历史修复候选报告，文件集本轮重建 | 312 | `5c5094d830966320de66b9abcbff28b043c67435e452a463f9d1ddce0a7a5c35` |
| 本轮开始、未编辑前 | 316 | `d54af45ba46b014699e99d4dd9ffa6c38de094f6eab57d576d50185873acee55` |
| 从初始集合排除下列四文件 | 312 | **精确重现历史 hash** `5c5094d8…` |
| 本轮最终专项代码，执行前后一致 | 318 | `0ef0db5d3c36dc8140494579bdb576efa9f3d65038d8bb7e06fa0a7f2e177523` |

| 后增文件 | 实际内容 | mtime（Asia/Shanghai，仅辅助） |
| --- | --- | --- |
| `scripts/docker/d1-linux.Dockerfile` | 容器验证镜像 | 2026-11-13 00:51:25 |
| `scripts/docker/d1-linux-entrypoint.sh` | 委派/端口转发验证入口 | 2026-11-13 00:55:57 |
| `scripts/p09-d1-linux-resources.mjs` | Linux 媒体资源资格专项 | 2026-11-13 00:53:10 |
| `scripts/lib/p09-d1-media-process.mjs` | 媒体 Worker 故障检查点 IPC 夹具 | 2026-11-13 00:55:57 |

历史报告完成于 **2026-11-13 00:40:55（Asia/Shanghai）**。精确重建 hash 证明原聚合所覆盖内容一致，不是仅凭 mtime 猜测 Runtime 没变。原报告没有逐文件历史 manifest；312 文件集合是本轮重建验证，未虚构历史记录。

四文件本轮均未执行、修改或删除，不能视作验收通过。原报告只对原命令/覆盖范围有效。修复前 `d04850…` 的两轮全绿不能沿用。

本轮只新增代码 `scripts/p09-d1-nonmedia.test.mjs`、`scripts/p09-d1-nonmedia-verification.mjs`；初始 316 文件无修改/移除，src/server/依赖/迁移/既有测试未改。见 [初始 manifest 与重建记录](d1-evidence/nonmedia-fingerprint.json)、[最终结果与前后 manifest](d1-evidence/nonmedia-results.json)。

## 实际执行结果

复用 Node test、`executionFixture`、真实本机 PG、现有 HTTP/Identity/WorkflowExecutionApi/Scheduler/State/Reader 与 test-only Fake。沿用夹具建立/销毁随机独立库，未连接生产库、不写既有业务数据、不调用模型/对象存储/媒体解码器。

执行 `node scripts/p09-d1-nonmedia-verification.mjs`，内部专项为 `node --experimental-strip-types --test scripts/p09-d1-nonmedia.test.mjs`。

| 检查 | 实际结果 | 边界 |
| --- | --- | --- |
| 最终专项 | **43/43 Passed**，失败/跳过/取消均 0，约 17.8 秒 | 42 子用例 + 1 父测试，不重复累计 |
| 初始专项版本 | 40/40 Passed | [初始日志](d1-evidence/nonmedia-initial.log)保留；后加 3 个下游用例，不能称两轮同版/完整验收 |
| Node syntax / Typecheck / Lint / git diff --check | 均退出 0 | lint 原范围为 src/server/vite，不包含新 MJS；MJS 经 syntax 与实际执行验证 |
| Build / 全量测试 / PG 全套 / R1～R4 / Chrome / 媒体 / 两轮完整回归 | **Not Run** | 本轮无产品/Runtime 实现变更，不用历史结果冒充新执行 |

[机器结果](d1-evidence/nonmedia-results.json)记录命令、统计、退出码、日志路径/SHA-256、前后指纹；[专项日志](d1-evidence/nonmedia-nonmedia.log)保留逐项结果。历史 `regression-results.json` 不改写。tracked diff 外的新增文件另做 whitespace 与本地链接核查。

新增断言：

1. 15 类合法数据各做正常提交和 durable 恢复：空 Text、Boolean false/true、JSON null、嵌套对象、单值 JSON 数组、三类型 multiple、空 multiple、混合端口、optional 缺失、1 MiB UTF-8 item、4 MiB 批次、64 slots。
2. PG Reader/HTTP 精确回读，false/null/空串不丢失，multiple JSON 数组 item 不多拆一层；summary 无 outputs、Viewer 无正文；staging 的 frozen outputId 也不可读。空 multiple/optional 缺失不虚构 slot。
3. running Attempt + recovery_blocked 经现有 Owner 维护入口重排，双 Worker 竞争后 operation/manifest/batch/outputIds/原 token 不变，单收据、单 Attempt，Executor 保持 1 次，迟到不同 payload 拒绝。
4. 等值容量允许；1 MiB+1、4 MiB+1、65 slots、缺 required、Boolean null、嵌套敏感键拒绝，manifest 保持 open、无 slots。容量按当前 canonical UTF-8 value bytes，不等同 HTTP 请求体上限。
5. PG trigger 在第一槽 INSERT 后抛错，batch/slots 全回滚、Attempt running；恢复同一 frozen manifest。COMMIT 回执丢失为真实 COMMIT 后显式注入客户端异常，**不是实际断网**；查账/重放同 batch/slots/receipt。
6. Text/Boolean/JSON data edge 的 multiple 下游保持顺序/item 边界，含 false/null/嵌套数组。
7. 专项项目内 assets/asset_versions/material_metadata/agent_invocations 均零；无 C02-04 资产写入。

恢复使用进程内 Worker 对象换主和真实 PG lease/operation/竞争；**本轮没有新增 OS SIGKILL/实际 PG 断网证明**。历史 R2/R3 按原版本原范围引用，不扩张结论。

## DP-01～08 收敛后状态

| 门禁 | 本轮新增 | 保留缺口 |
| --- | --- | --- |
| DP-01 | 类型/空值/multiple/容量、稳定输出身份恢复 | 新旧 Reader 部署切换/回滚端到端 Not Run |
| DP-02 | 无，不改媒体 gate | 解码/隔离/峰值/OOM/监控/超时/并发/部署容量 Blocked |
| DP-03 | false/null 多槽失败回滚、唯一 batch/receipt、超限不发布 | 媒体端到端受 DP-02 阻断；未重跑全部可见性矩阵 |
| DP-04 | 15 类恢复、双 Worker、原 token、不重 execute、COMMIT 注入查账 | 完整媒体恢复/多进程故障链 Blocked；无新 OS 故障实验 |
| DP-05 | 各类型 summary/content、Viewer 拒绝、staging 不可见 | 原四角色/撤权/IDOR 证据按旧范围复用；媒体 GET 撤权 Blocked；无新 Chrome |
| DP-06 | 未写资产/Invocation，既有来源实现不变 | 资产输入来源完整矩阵 Not Run；Version 来源由 C02-04 验收 |
| DP-07 | 不扩大既有 pin/cleanup 结论 | 所有引用根逐类竞争 Not Run；媒体损坏后消费者链 Blocked |
| DP-08 | [接口/事务待审材料](c02-04-technical-review.md)完成 | promotion/save-asset/Canvas/AS-01～09 未实施；完整 D1 门禁未满足 |

JSON/Text/Boolean 提交、受控读取与已知结果恢复已获得直接专项证据，可作为后续非媒体设计/接口准备的可靠工程基础。Output Commit/授权/fencing/历史不可变沿用原机制。此结论不代表生产 Executor 已开放，部署兼容/来源/引用生命周期也仍有缺口。

引用保护原语可复用，但尚未证明 promotion/AssetVersion/Canvas 原子恢复。C02-04 继续 Blocked；媒体挂起、不再探索环境，不以非媒体专项替代 D1 整体验收。

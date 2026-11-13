# D1 最终开发复核｜2026-11-13

> C03 Development Acceptance **Accepted / Closed**，同 Run Chrome 5/5。预置可执行 v2 Definition，正式 UI 从 Canvas 绑定开始。E1-B / Review 继续 Deferred，生产发布 Blocked。 [C03 最终验收](c03-final-development-review.md)。下方复审与原记录保留为历史。

> **C03 复审（2026-11-13）：** C03-ENG 以固定版本 Text 非审核导出为当前交付范围。E1-B / Review **Deferred**，事后审核、Approved 和 Review ID 作为交付前置均 **Superseded**。Text API/PG 闭环通过，C03 保持开放，待确认 v2 入口并补同 Run Chrome 串联。 见 [C03 最终开发验收复审](c03-final-development-review.md)。下文相关旧门禁保留为历史。

## 产品范围确认与最终结论

D1 **Development Acceptance：Accepted / Closed**。产品确认保留兼容 Reader、历史 Attempt / Slot、数据读取能力及下方回退步骤。旧二进制回退、实际部署切换及生产恢复演练属于发布验收，无需新增开发测试。图内显式 save-asset 从本次开发退出范围排除，登记为待业务语义批准的独立后续能力。已确认交接为 Output Commit → 事后 Text Promotion → 固定 AssetVersion。

复用下方 DP-01～08 适用证据，包括 Reader 专项 1/1、引用生命周期、非媒体提交/恢复、真实 API/PG Promotion 和既有 Worker 资格。本次核对无剩余开发阻断。P0-02 保持 Open，C02-04B 开发 Accepted / Closed，生产发布 Blocked。C03 Text 实测见 [闭环记录](c03-text-fake-acceptance.md)。下方开放事项为范围确认前的历史记录。

G03 架构审查保持 **Accepted / Closed**。G03-01、G03-02、G03-03 均为 **Development Accepted / Closed**，分别复用正式 Server/API-only 2/2、Chrome 与隔离 PostgreSQL 9/9，以及同轮 Typecheck、ESLint 和生产构建。线上旧 AI 路由部署及代理核查单独登记为 **Open / Not Verified**。当前候选的 404 证据仅覆盖本地受测装配。 [G03 修复与证据](g03-closeout.md)

D1 保持 **Implementation Complete / Development Acceptance Open**。普通 Output Commit 和事后显式 Promotion 的 GD-02 交接证据足以准备 C03 的 Text 子链路。本页已给出保留兼容 Reader 的回退步骤。整包开发关闭仍需确认当前能力范围对显式 save-asset 节点的处理，并明确是否承诺旧二进制回退。P0-02 为独立生产门禁。

| 条件 | 分类与证据 | 开发剩余工作 |
| --- | --- | --- |
| DP-01 Reader 切换及兼容性 | **已实现，定向补证通过**。兼容 Reader 可读无 Batch 的成功历史 Attempt。当前 Output Slot 正文与节点 Attempt 投影一致。两类摘要在 API 进程重启后相同，历史 Attempt 未改写或回填。 [测试](../../../scripts/p09-d1-reader-compatibility.test.mjs) | 关闭本地兼容读取证据缺口。正式部署顺序另列。 |
| DP-01 Reader 回退 | **兼容读取原语已实现，发布回退路径未验证**。新 Reader 同时支持两类记录，旧投影继续读成功 Attempt 正文。当前补测使用同一 API 版本重启。 [Reader](../../../server/src/modules/workflow-runtime/outputs.ts) · [回退原则](d1-run-output-persistence-design.md) | 本页给出保留兼容 Reader 的非破坏性回退步骤。若开发交付仍承诺切换旧二进制，须先确定目标版本和入口，再补一项隔离兼容验证。真实生产切换、回滚和容量演练归发布验收。 |
| DP-02 媒体与 P0-02 | **已有切片证据 / 仅生产项独立开放**。PNG/JPEG Promotion 和 Worker 资格按记录覆盖实际装配。decoder OOM 端到端恢复仍为 Not Verified。 [状态总表](acceptance-status-2026-11-13.md) | 保持 fail-closed。正式媒体环境资格及 P0-02 归生产门禁。 |
| DP-03～04 提交、幂等及恢复 | **已实现且已有证据**。复用非媒体提交、双 Worker 竞争、原 token 与回执查账。已知结果恢复与未知结果阻断均有专项。媒体生产故障全链路独立。 [D1 非媒体证据](d1-nonmedia-convergence.md) | 复用适用证据。 |
| DP-05～06 权限、完整性及来源 | **已实现且已有证据**。复用非媒体受控回读、媒体 GET 的权限/撤权/字节校验及固定版本 Simulation 继承。 [媒体 GET](c02-04b-b1-final-gate-2026-11-13.md) · [Simulation 修复](dp06-simulation-inheritance-fix.md) | 按现有适用范围复用。 |
| DP-07 引用生命周期 | **已实现且已有证据**。后续 A 门禁报告已覆盖静态引用根、双顺序 pin/delete 和重复引用。已发布输出保留，未知或未决 operation 受保护。历史证据也覆盖宽限和清理续跑。 [引用根与竞争](c02-04a-development-gate-final-report.md) · [D1 实施记录](d1-implementation.md) | 现有开发范围复用。自动清理启用、长期保留和媒体故障全组合归相应后续范围。 |
| DP-08 普通输出及事后另存 | **已实现且已有证据**。D1 发布成功输出。C02-04 独立事务创建 AssetVersion/来源/Receipt，同键恢复且原 Run 不回填。Canvas 固定引用和 E1-A 固定版本下载已有证据。 [A 验收](c02-04a-l2-acceptance.md) · [矩阵](acceptance-matrix.md) | C03 串联验证可复用这些前置能力，独立验证同一条业务链上的 ID 和来源连续性。 |
| DP-08 图内显式 save-asset | **尚未实现**。默认 registry 声明节点但不开放执行。现有 Promotion 是独立操作，缺同事务固定 Version Slot 与节点成功的路径。 [节点 registry](../../../src/infrastructure/repository/workflow-node-registry.ts#L61) · [GD-02](gd-02-output-commit-contract-draft.md) | 确认 D1/C03 Text 切片使用事后 Promotion，图内节点留在既有 C02-04/GD-02 后续范围。若完整 C03 选定图内节点，先审定该交接，再由所属任务复用现有事务绑定资产服务、Receipt 和 Output Commit，增加同事务发布和失败回滚的定向证据。 |

本轮新增专项使用现有隔离 PostgreSQL 及 Fake 夹具，通过 **1/1**。历史场景由 fixture 构造。该测试验证当前兼容 Reader 与 Attempt 投影在同版本 API 重启前后的一致性。旧二进制回退及实际生产切换仍待验证。未重跑 G03、媒体或故障注入专项。

## Reader 回退步骤

1. 在受控发布窗口停止新的 Workflow 启动和 Promotion 写入。现有 Server 的 `FORGE_AGENT_RUNTIME_ENABLED=false` 同时停止 Agent 与 Workflow 后台循环的装配，API 命令仍可能接收，因此该环境变量不能单独用作写入封锁。使用已有流量控制限制写入口。如果部署没有选择性封锁能力，先进入维护窗口。 [Server 入口](../../../server/src/index.ts#L58)
2. 在关闭 Worker 装配前核对排队任务、活跃租约及未决 Output Operation。优先让已知任务走现有 drain 或恢复。保留无法确认的 operation 及其对象，依现有恢复规则处理。记录代表性历史 Attempt、当前 Batch/Slot 和固定 AssetVersion 的标识。
3. 保留 021 schema、已发布记录、Receipt、对象和兼容 Reader。继续使用节点 Attempt 投影读取历史正文，当前类型化输出走现有 summary/content。若必须换用旧二进制，在隔离副本验证其读写兼容后再确定是否纳入回退范围。
4. 恢复流量前核对上述标识及项目权限，确保历史无回填、当前 Output ID 仍能回读、资产引用仍指向原版本。生产代理、维护窗口和部署演练由发布验收核对。

## C03 执行入口

GD-02 的普通输出及独立 Text Promotion 交接满足 **C03-ENG Text 子链路**所需能力。完整 C03 的 GD-02 适用范围仍需明确，且 E1-A 的 Text 下载证据仅覆盖已批准切片。完整 C03 仍受现有 E 事后审核和正式导出政策约束。 [C03 计划](c03-end-to-end-production-validation-plan.md)

> 使用现有隔离 PostgreSQL、Server API 和 test-only Fake 装配，按 C03 E2E-01～04、06、07、10 的 Text 适用断言准备部分链路验证。由 Canvas 发起同一 Run，记录 Execution、Attempt 和 Output ID，显式 Promotion 后核对 Receipt、固定 AssetVersion、来源及 Canvas 引用，再经 E1-A 下载真实 UTF-8 文件并核对摘要。复用既有分段证据，补同一次 Run 的跨域连续性。审核及完整交付分别登记为依赖缺口，图内 save-asset 按实际声明范围判定。执行安排在本轮确认后。

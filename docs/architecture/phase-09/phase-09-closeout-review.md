# Phase 09 阶段收口与下一阶段建议｜2026-11-13

> **2026-11-14 更新：** P0-02A **Passed**，L1 Personal 当前必验已完成；P0-02B **Deferred**，生产图片 Promotion **Blocked**。D3 正常 Server 真实 Provider 已通过。下方保留前次评审结论，当前执行范围见 [实施计划](implementation-plan.md)和 [L1 验收](p0-02-l1-personal-acceptance.md)。

核心开发切片已关闭，包括 D2 首个真实 Text 节点。Phase 09 **生产发布 Blocked**。面向普通用户的真实画布创作仍缺正常 Server 装配、Prompt 入口和结果导航。以下按现行决定与实测范围归并工作项，历史阶段名称和证据原样保留。 [验收矩阵](acceptance-matrix.md) · [风险与决策](risks-and-decisions.md) · [D2 最终验收](d2-final-development-acceptance.md)

## 工作项矩阵

| 工作项及原目标 | 实现与证据 | 开发状态及剩余 | 后续开发影响 | 生产状态及阻断 |
| --- | --- | --- | --- | --- |
| P09-A · 冻结边界 | Binding、v2、恢复、权限、隐私五份 Approved ADR | 已批准，合同继续适用 | 提供约束 | 不构成独立发布阻断 |
| B01/B02 · 图契约、持久化与队列 | [B01](b01-implementation.md) · [B02](b02-implementation.md) | 工程基线已验证 | 可复用 | 目标部署纳入 F |
| B03/B04 · 执行 API、Scheduler/Fake | [B03](b03-implementation.md) · [B04](b04-implementation.md) | 已验证执行、状态与控制，安全 Retry 另列 | 可复用 | 目标部署纳入 F |
| B05-R1～R4 · HTTP、多 Worker、恢复与性能 | [B05 验收](b05-acceptance.md)及 [R4](b05-r4-final-acceptance.md) | 现有工程证据已登记，生产长稳独立 | 可复用 | F 核对目标环境，不替代 P0-02 |
| C01/G01/C02-00 · Canvas 绑定、脱敏投影、浏览器基线 | [C01](c01-canvas-workflow-binding.md) · [G01](c01-g01-definition-read-projection.md) · [浏览器基线](acceptance-matrix.md) | 关闭范围已完成 | 可复用 | 无独立发布阻断 |
| C02-01/G02/C02-02 · 受控 v2 写入、固定 revision 升级、三类连线 | [v2 写入](c02-01-definition-v2-write.md) · [G02](c02-g02-binding-revision-upgrade.md) · [Chrome](c02-02-canvas-visual-connections.md) | Closed。完整编辑与跨页协调独立 | 可复用 | 无独立发布阻断 |
| C02-03 · Canvas 执行、状态、历史与取消 | [实现及验收](c02-03-canvas-workflow-execution.md) | Closed。Retry 仍受安全门禁 | 可复用 | 适用 F |
| D1/GD-02 · Output 持久化与交接 | [D1 复核](d1-final-development-review.md) | D1 Accepted / Closed。普通提交和事后 Promotion 已验证。图内节点、旧二进制回退独立 | 可复用 | 真实部署切换、回退及媒体资格独立 |
| C02-04A · Text Promotion | [真实验收](c02-04a-l2-acceptance.md) · [恢复](g03-closeout.md) | Accepted / Closed | 可复用 | 无独立发布阻断 |
| C02-04B/B1/Worker · PNG/JPEG Promotion 和隔离 | [状态和原证据](acceptance-status-2026-11-13.md) | Accepted / Closed。独立 Worker 资格和 P0-01 已通过 | P0-02 不阻断开发 | **Blocked**，P0-02 Open |
| E1-A · 固定 Text 下载 | [专项](e1a-evidence/browser-results.json) · [矩阵](acceptance-matrix.md) | Accepted / Closed | 可复用 | 适用 F |
| C03 · Fake 工程交付链路 | [同 Run Chrome](c03-final-development-review.md) | Accepted / Closed。范围为预置 v2 与 Text，Editor、真实 AI 独立 | 已满足 D2 前置 | 适用 F |
| G03/G03-01～03 · 架构审查、旧 AI 入口、分页与 Text 恢复 | [审查](g03-architecture-review.md) · [修复](g03-closeout.md) | Accepted / Closed。线上旧 AI 入口部署核查开放 | 可复用 | 实际部署须确认旧入口关闭 |
| G03-04～06/08 · 投影一致性、旧资产源、Review 读取耦合、列表性能 | [代码发现](g03-architecture-review.md) | Open。随相关场景改动定向修复 | 不阻断核心开发 | 目标环境严重性纳入 F |
| G03-07 / D2 · 真实 Workflow Executor | [D2 最终验收](d2-final-development-acceptance.md) | 首个 LLM Text **Development Accepted / Closed**。默认 Server 装配与普通用户入口 Open | 可继续用户切片，正常用户路径仍阻断 | 隔离证据已通过，生产真实 AI 与 F 待验 |
| E1-B / Review 与高级导出 | [有效决策](risks-and-decisions.md) · [资产集成](asset-integration.md) | Deferred。Server 事后审核只读历史，媒体/高级导出未交付 | 无当前 Text 开发阻断 | 当前批准范围无独立阻断，扩大交付范围时另议 |
| Workflow Editor 与同步 | v2 受控写入、固定图与连线已有，Studio 完整编辑、实时通知、草稿协调开放 | Backlog。先做可用 Prompt 入口 | 阻断自定义 Workflow，自带模板可推进 | 若发布承诺自定义图则须补齐 |
| 图内 `save-asset` | 目录占位，事后 Promotion 已交付 | Deferred / 待业务语义批准 | 不阻断手动交付 | 当前范围无独立阻断 |
| Run/Node Retry 与未知结果 | 已有 lease、fencing、同键恢复及未知结果阻断 | Retry 仍禁用，收费对账和用户可见恢复待做 | 不阻断单次受控创作，限制连续体验 | 真实 AI 发布需明确异常运维与费用处理 |
| P0-02 · Worker 故障隔离及恢复 | Worker Crash Pass，OOM Isolation Partially Verified，OOM 端到端 Not Verified | 独立生产门禁 | 不阻断开发 | **Open / Blocks PNG/JPEG Promotion Release** |
| P09-F 与真实 AI 发布验收 | 已有局部权限、持久化、恢复及性能证据 | 开放。部署、监控、容量、备份、回退、线上入口核查和发布范围未完成 | 非生产开发可继续 | **Blocked**，按实际发布范围核对门禁 |

旧事后 Review、Approved、Review ID 作为普通交付前置的要求为 **Superseded**。固定双轮和无关全量回归的默认开发要求亦已替代。现行 C03/E1-A 规则保留项目权限、执行中必要审批、固定版本、完整性和来源。 [C03 复审](c03-final-development-review.md)

## 普通用户可用能力

| 场景 | 现有 UI 与技术基础 | 独立使用边界 |
| --- | --- | --- |
| 进入画布 | Local 可进入画布编辑。Server 已有登录、创建/选择项目、创建画布与对象编辑。 | 持久化与生成需要项目归属，未见必须先创建资产的门禁。首页原型入口会要求先创建或选项目，属于上手摩擦。 |
| 画布真实 Text | Canvas 能绑定现有 v2，预检、启动、跟踪 Run。真实 Text 已通过隔离装配及预置图。 | 默认 Server 未装配 D2 Executor。首版 Prompt 来自预置图的 `asset.text@1`，没有正常用户编辑 Prompt 并发起真实 Run 的入口。 |
| 多轮与多节点 | Runtime 的 DAG、连续调度、数据边、失败传播经 Fake 验证。D2 实测为文本源加一次 LLM。 | 画布真实多轮、多个真实节点和跨次会话未验收。Local 原型迭代及 Server Agent 属独立路径。 |
| 图像生成 | Server Agent Runner 有 TokenBox 图片调用与 Material/版本写入路径，Worker 已具备 PNG/JPEG Promotion。 | Workflow 图片 manifest 未启用。用户不能在正常画布路径独立完成「写提示 → 真实图片 → 保存 → 下载」。图片生成与图片 Promotion 证据各自成立。 |
| 输出、资产与导出 | 有 Run/Attempt/Output、手动 Promotion、版本列表及固定 Text 下载。历史固定引用与同键恢复已验证。 | 可查看和下载固定历史 Text 版本。恢复原引用和下载已有文件与任意旧版本回滚是不同能力，后者没有本轮验收证据。Invocation/用量补验通过认证 API，常规界面只展示调用摘要。 |
| 失败与取消 | Output Commit 独立于后续节点，已发布成功 Attempt 可保留。失败、取消或未知的未提交 Attempt 不产生成功 Slot。 | 不自动重放付费请求。已知持久结果可恢复，未知需对账。面向用户的异常说明和恢复导航仍可补齐。 |

代码核对涵盖 [Local 入口](../../../src/App.tsx#L103)、[Server 工作台](../../../src/server-mode/ServerModeWorkspace.tsx)、[默认装配](../../../server/src/index.ts#L59)、[真实验收装配](../../../server/src/modules/workflow-runtime/d2-text.ts#L12)、[Agent 图片路径](../../../server/src/modules/agent-runtime/runner.ts#L88)及 [Promotion 输出选择](../../../server/src/modules/workflow-runtime/promotion.ts#L22)。本轮未重新操作产品。

## 优先级

| 候选 | 用户价值、基础与依赖 | 复杂度和主要风险 | MVP 与顺序 |
| --- | --- | --- | --- |
| G · 正常 Server 启用真实 Text | 将已验收 Runtime、Provider、权限与额度接入默认关闭的项目级装配，提供首个可用真实入口 | 中。双 registry 漂移、错项目计费、未知结果 | **必需，1** |
| D · 画布创作入口 | 让用户从画布输入 Prompt、执行、查看来源并手动保存下载。复用项目、Canvas、Promotion 与 Text Export | 中。Prompt 对应 revision、刷新和跨账号隔离 | **必需，2** |
| A · 单一真实图片生成 | 最直接支撑游戏素材创作，复用 Agent Provider 和 D1/Worker/Promotion。补固定图像交付 | 高。外部调用、对象完整性、隔离、容量与发布门禁 | **游戏素材 MVP 必需，3** |
| F · P0-02 | 验证图片生产故障时的 API 可用性和恢复，复用现有方案 | 高。安全测试环境与 OOM 窗口观测 | **图片发布必需**。开发阶段可并行准备，发布前必须通过 |
| B · 多节点真实 Workflow | 支持多步生产。现有 DAG/Fake 为基础，真实节点需逐一落实预算、幂等、恢复 | 高。费用累积、部分失败与来源 | 首版单任务素材不必需，待单图链路稳定 |
| C · 完整 Workflow Editor | 用户自由编排。已有图契约与受控写入 | 高。版本、草稿冲突和权限 | 首版模板驱动不必需，保留 Backlog |
| E · 图内 save-asset | 自动化批次落资产，已有手动 Promotion | 中高。事务时序、重复版本和错误恢复 | 手动路径足够，待业务语义批准 |

1. **正常 Server 真实 Text 装配。** 使用现有 Adapter、版本化 registry、权限和一次派发约束，项目能力默认关闭。验收覆盖批准项目运行成功、无权限及重复请求零额外调用、未知状态可对账、同一 Run 可资产化并下载。沿用本轮证据，仅补正常入口差异。
2. **画布 Prompt 到交付。** 用户能创建/选项目、在空画布输入并修改 Prompt、执行模板、查看用量与结果、选择保存和下载。无需提前创建资产或手工配置 Definition。验收由普通项目成员在 Chrome 独立完成，校验刷新、权限和固定版本。沿用现有画布与设计系统。
3. **首个真实图片模板。** 先限定单次生成、单种批准媒体格式和显式保存，补私有对象回读与固定版本下载。验收覆盖调用归属、对象 SHA-256、失败/撤权无假成功、同键无重复。生产发布前完成适用 Worker 和 F 门禁。

## 待产品决策

- 确认 MVP 是否采用模板驱动，首批启用的项目、角色与计费策略。该决策决定正常 Server 能力门槛和 Prompt 入口范围。
- 确认首个图片素材场景、输出格式与生产发布范围。若发布包含图片 Promotion，明确 P0-02 的隔离验收环境和执行时点。

Notion 路线图待同步。当前 Notion 插件的 fetch 和 search 均返回 HTTP 传输错误，未能读取现行页面或写入状态。 [待同步路线图](https://app.notion.com/p/411ac9046c55812aa3c6cdbab9339cdb)

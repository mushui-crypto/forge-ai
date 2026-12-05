会话恢复基线增量：[PG证据与删除裁决](25-conversation-recovery-baseline.md)。24 pass/0 fail/0 skip，新增单调性及历史歧义断言；保留必要兼容层，待独立复审。

Post130 离线筛查：[候选裁决、未调查范围与验证](24-post130-screen.md)。基线 13d1d2b，文档交付；未完成运行期迁移，会话恢复基线继续开放。
[旧回复归属与 Reader 进程合同](26-reader-process-and-legacy-identity.md)记录反向歧义的历史写入边界、两个真实调用方迁移和前后各15项测试。
[批次派发的会话字段](27-batch-dispatch-session.md)记录 Director 实际消费字段、已删除的用户投影与隔离 PG 回归。
[素材会话切换与在途读取](28-material-session-transition.md)记录已复现的缓存竞态、回归与 Chrome 验证限制。

2026-12-01 Item55 / P1-5 本地增量：[六条 Worker 错误输出 owner / ADR-023](./23-worker-error-contract.md)。基线 main fc7bc02；删除六份同合同实现，调度不变，待独立复审；仅此切口收口，以下历史进度不代表其他 PR 已合并。

[ADR-033：云端导出下载的 60 秒截止时间与调用方取消](33-cloud-export-download-timeout.md)（本地待独立复审）。

当前进度以 [治理证据与剩余价值](./17-current-governance-evidence.md) 顶部更新为准（main `fc7bc02`，2026-11-30）。Item47/PR116与Item51/PR119已合并；[Item52值比较解耦](./19-value-identity.md)完成本地迁移与限定验证，等待独立复审。Item43交互风险仍开放且暂停重复实验；远程CI付款未启动，本批无生产操作。下方任务池保留历史候选，不是自动实施清单；未调查不等于无价值。

# 架构基线与治理任务池

Item56当前独立批次：[Workflow字节身份与staging依赖](21-workflow-byte-identity.md)。删除reader/capture/export对写owner的摘要依赖，迁移全部旧调用方并删除旧导出，独立行为/PG/导入图守卫见ADR；待PR独立复审。P1-2其余血缘、P1-5关联链及其他未调查范围继续开放，不把这个小切口写成全仓治理完成。

Workflow 的 429 等待头与剩余十二领域逐项判断见[HTTP 限流合同](./31-workflow-rate-limit-http.md)。

[Item53 checkpoint 执行上下文](20-phase09-checkpoint-context.md)：两个真实恢复入口绑定 Node 运行时/启动选项摘要；仅收口已实证跨测试选择误复用，完整环境与必验政策仍开放。

Item29 当前依赖图与直接边界本地实现见 [证据、限制与复现命令](./item29/README.md)。这是对历史底图的增量更新：已解析图与未知引用分别报告，直接边界 fixture/CI 已接入，完整架构与状态 owner 治理仍开放。

**基线日期：2026-11-28**
**文档性质：只读盘点整合；不改变业务实现、数据结构、配置或测试行为。**

本目录把三份独立只读盘点汇合为一份可审阅的当前基线。来源提交为：

- [`01-system-map.md`](./01-system-map.md)：系统入口、模块职责、依赖图、数据流和跨层风险（`913f211`）。
- [`02-domain-state-contracts.md`](./02-domain-state-contracts.md)：领域概念、状态所有权、API/数据契约、重复实现和兼容约束（`4222f1e`）。
- [`03-quality-and-guardrails.md`](./03-quality-and-guardrails.md)：测试/CI 分层、环境前置条件、可机器执行的架构规则和质量任务（`38b246fd36cef6fa45c937ae15933c82d59bc60a`）。

来源提交只包含对应盘点文件；本次整合没有 cherry-pick 其它文件。当前 worktree 原有的 `package-lock.json` 修改保留原样，未纳入本次提交。

源码盘点基于 `ee92ef4` 的 2026-11-28 快照；后续 main 的变化和治理实现应另附证据，不能用本目录的旧统计或候选项替代最新实现。整合保留来源结论，清理行尾空白、修复失效的源码行号链接，并校正 Provider 依赖方向及兼容层图示；未新增数据同步或只读封口实现。

Item33 本地实施候选：[HTTP route metadata ADR](./16-item33-http-route-metadata.md)。请求局部日志状态、原匹配点模板、前置阶段标签及fixture/CI已接线，等待独立复审；[15号历史规格](./15-item32-http-route-log-spec.md)不代表当前未实施状态。

## 如何阅读这份基线

后续治理进度：[脚本语法门禁闭环（2026-11-29）](./04-script-syntax-gate.md)。该批先复核 CI/package 选择的真实交集，未为不重复的完整调用建立 manifest；实施任务池中无需产品决策的 MJS 语法子项，统一进入现有 lint 并删除三条局部手选检查。原盘点统计继续作为历史基线。

Orca Item19 后续批次：[phase-09 回归执行收敛 ADR](./05-phase09-regression-kernel.md)。承认并删除三个阶段 runner 的真实选择/循环重复，保留两个 checkpoint 与 D1 最后汇总等有意差异及三个原入口；不把无相同完整 argv 等同于无重复实现，也不声称完成 CI 测试矩阵或 P0-3 全项。

每份盘点都区分三种陈述：

- **事实**：能由当前源码、迁移、脚本或可复现命令直接验证。
- **推断**：由事实推导出的耦合、风险或治理候选，不能当作已批准的设计。
- **待决策**：需要产品、架构或部署约束确认的边界；本文不替代 ADR、迁移方案或发布批准。

历史架构 README、阶段报告和提案只提供背景。它们写出的“目标结构”“待确认方案”不代表当前实现；当前实现以入口、调用、持久化和测试证据为准。

## 当前基线结论

**事实**

- 产品根路径进入 Server Mode，`/admin` 进入站点管理；旧 Local/IndexedDB/Mock 图仍存在于兼容和回归边界，但当前产品入口不挂载它，也没有自动双写。
- 服务端是 Node HTTP 单体进程，承担 API、静态文件和进程内 Agent、Workflow、Production、派生、删除 Worker；PostgreSQL 保存领域和运行记录，S3/RustFS 保存文件内容。
- 浏览器通过同源 API client 或 `app/service-access` 访问服务端；模型供应商、数据库和对象存储凭据位于服务端边界。共享领域类型、图校验和少量导出 helper 仍被浏览器与服务端共同使用。
- PostgreSQL migration 采用追加语义；Workflow v1 需要可读，v2 通过精确的 schema/registry/manifest 识别，历史执行使用已持久化的定义和执行快照。
- API envelope、幂等键、expected revision、跨项目资源归属检查、未知 provider outcome 不自动重放，以及 localStorage/IndexedDB 迁移保留原始快照/校验/回滚，是当前兼容性约束。

**推断**

当前最需要降低的是“同一概念有多个写入口或状态投影”带来的不确定性：Local 与 Server 双模型、Workflow 执行状态簇、结果投影、Review/usage/error/conversation 的平行账本，以及 UI/服务端越过窄 Port 的导入。优先做边界和读模型治理，比大规模搬目录或更换框架更安全。

**待决策**

Local 兼容图的保留期限和迁移触发方式、PostgreSQL/S3/Worker 的生产拆分、Workflow/Review/Production 的首发能力、usage ledger 唯一来源、测试层在 PR 中的必需级别、真实 Provider 和 PP V1.1 Linux 验收环境，都需要单独批准后再实现。

## Single Source of Truth（SSOT）与状态所有权

下表是盘点时的权威写入者和允许的投影。对于云端持久化领域数据，React、URL、sessionStorage、localStorage、Worker 内存和签名 URL 缓存不能替代 PostgreSQL/对象存储；浏览器交互态和旧 Local 数据仍由表中各自的 owner 管理。

| 状态/概念 | 当前权威所有者 | 允许的副本/投影 | 不能据此推断的事项 |
| --- | --- | --- | --- |
| Identity、Session、CSRF、Membership、Role、资源授权 | PostgreSQL + Identity/Membership/Authorization 服务 | HttpOnly cookie、请求作用域、UI role DTO、Worker 重新校验结果 | 浏览器 cookie 不是权限数据库；Local user 不是云端身份 |
| Project、Context、Canvas document/object、Workflow definition | PostgreSQL repository / ServerModeService | React 编辑态、URL 当前项目、草稿或 sessionStorage intent | 选择、视口、Undo/Redo、DOM 装饰线不是持久化领域对象 |
| Asset、AssetVersion、Review、Export、Material metadata | PostgreSQL；文件内容在私有 S3/RustFS | Asset/Output UI、签名 URL、下载缓存 | 下载完成不等于 ExportRecord 完成；Local AssetStore 不应双写 |
| Workflow Execution、NodeRun、Attempt、OutputSlot | PostgreSQL 中的 execution snapshot 和运行记录；Scheduler/Runner 只推进受约束状态 | Output Card、Canvas output、轮询状态、日志投影 | Job lease、TaskRun、NodeRun、OutputSlot 不是可互换的一个状态 |
| Agent Task/Run/Job、Invocation、ModelOperation、trace | PostgreSQL durable record；Job lease 由服务端 Worker 获取 | Agent UI、进程内 runner 状态、usage/log 展示 | provider in-flight 不是全局 durable 限额；未知 outcome 不能自动 replay |
| Canvas selection、viewport、拖拽、撤销栈 | React state/ref 及明确的兼容 journal（如有） | sessionStorage、组件局部状态 | 刷新、多标签和跨设备语义尚未被统一解决 |
| Local/IndexedDB 旧工作区数据 | IndexedDB/DatabaseManager 兼容层 | 回归 fixture、旧组件读取 | 兼容层仍存在不代表它是产品写入路径 |

### 状态分层规则

1. **领域事实**由 PostgreSQL/S3 及其 Service/Repository 写入；对外 API 只返回经过授权和 schema 校验的 DTO。
2. **运行操作状态**（job lease、attempt、scheduler checkpoint）服务于执行恢复；它可以引用领域 Run，但不能取代领域 Run 的用户可见语义。
3. **UI 状态**只负责编辑体验、加载和投影；UI 不直接写 PostgreSQL、S3 或模型供应商。
4. **兼容状态**只在明确的 adapter、迁移或回归入口中读取/写入；任何迁移必须保留 raw snapshot、原 ID、hash、校验、失败恢复和回滚路径。

## 模块依赖方向

目标是把当前已验证的边界逐步收敛为单向依赖；这是一条治理规则，不是已经完成的目录迁移。

```mermaid
flowchart LR
  UI[Server Mode UI / Canvas] --> Access[API client + narrow service-access ports]
  Access --> HTTP[HTTP router / business handlers]
  HTTP --> Auth[Identity + Membership + Authorization]
  HTTP --> Domain[Server domain services]
  Domain --> Repo[PostgreSQL repositories]
  Domain --> Runtime[Agent / Workflow / Production runtime]
  Runtime --> Repo
  Runtime --> Storage[Object storage + media workers]
  UI --> Shared[Pure shared contracts / graph / registry]
  Domain --> Shared
  Runtime --> Shared
  Legacy[Local / IndexedDB compatibility] --> Compat[Explicit adapter boundary]
  Compat --> Shared
  Runtime --> Provider[Model provider adapter]
  Provider -. server-only credentials .-> Secrets[Server environment]
```

允许的方向和当前偏差如下：

- **允许**：UI → API client/窄 Port → HTTP → 授权/领域服务 → Repository/Runtime/Storage；各层可依赖无副作用的共享类型、schema 和图规则。
- **当前偏差**：`src/server-mode` 仍有对旧 `src/services/workflow/*`、repository 实现的直接导入；服务端 Asset Skill、ZIP/export、game starter 已改用 `src/shared/export-file-builder.ts`（本批更新）；Local service/repository 与 Server service/repository 并行存在。
- **禁止新增**：UI 直接导入 `server/src`、`pg`、S3/provider adapter 或读取服务端密钥；服务端新增对 Local service 的运行时反向依赖；把类型导入改成带副作用的值导入。
- **治理顺序**：先统计和报告值导入边界，提取纯契约并保持 re-export 兼容，再按小 PR 拆 handler/adapter；不在本基线中移动目录、替换框架或迁移数据。

## 重复/平行实现登记

这些是有证据的并行实现候选，不是本次可直接删除的清单。删除前必须先冻结契约、完成兼容读取和回滚验证，并得到产品/架构批准。

| 平行实现 | 当前证据 | 统一方向 | 删除目标（需批准） | 防回归守卫 |
| --- | --- | --- | --- | --- |
| Local IndexedDB domain/service 与 Server PostgreSQL domain/service | `src/services/*`、`src/infrastructure/database/*` 与 `server/src/modules/*`、`server/src/persistence/*` 各有写路径 | Server Mode 为产品写入权威；Local 仅兼容/回归 | 删除或只读封存 Local 写入口、旧双写 facade | composition-root guard、Local read-only marker、旧 key 迁移 contract |
| Workflow Execution / TaskRun / NodeRun / Job.state / recovery_state | API、Scheduler、Runner、SQL 分别推进状态 | 用 versioned execution read DTO 映射多种底层状态 | 删除 UI 对底层表/多套状态的直接读取 | 状态映射 fixture、刷新/重启/lease-loss/output-recovery contract |
| OutputSlot、Output Card、Canvas output | promotion、UI card、Canvas projection 各保存结果引用 | Attempt/OutputSlot 保存事实，Card/Canvas 只作引用/投影 | 删除重复 payload 或只保留 projection reference | lineage invariant、幂等 promotion、unknown outcome 不 replay |
| Local/Server Agent Tool Registry、TokenBox client/provider | 五工具纯 predicate 已共享，执行、schema、扩展工具和 provider 仍有不同安全边界 | [本批只共享冻结输入与五值类型](./07-shared-agent-tool-input.md)，其余最小 schema/version 另行评估；执行器分开 | 已删旧 predicate 定义/导出及 server → Local executor 两条 value import；未删除 registry/provider facade | 独立真值/基线差分、type union/narrowing、精确导入/纯边界；后续仍需 schema contract/secret scan |
| Local Review、Server Review、Production Review | 三套决定/审计语义并存；Server 写闭环尚未开放 | 先定义 reference/decision ownership，不强行合并 | 删除未被产品入口和回归 fixture 使用的旧写路径 | review lifecycle matrix、跨项目授权 fixture |
| Error 类型、usage ledger、Conversation reply/preview/checkpoint | 多处记录 code/status/retryable、provider usage、消息和恢复状态 | 统一 envelope、字段和生命周期矩阵，保留底层实现差异 | 删除重复 ledger/legacy reply 仅在读写覆盖后进行 | contract tests、request/run/project correlation、replay fixtures |
| 共享 ZIP/hash/name builder（本批完成） | 七个调用方统一导入 `src/shared/export-file-builder.ts` | 单份无 import 纯工具；领域包装保持独立 | 已删除旧 Local helper 路径与五条 server 反向箭头 | golden/独立 ZIP 解析、真实限额、AST 负向守卫 |

## 本批进度：共享导出工具（2026-11-29）

P0-4 的导出工具子项已迁移到 `src/shared/export-file-builder.ts`；五个 server 模块、Local ExportService 和测试已统一切换，旧文件删除，无 re-export。方案、合同、外部消费证据、回滚与验证限制见 [ADR 与进度](./06-shared-export-builder.md)。本文件其余统计为历史盘点，不代表继续存在旧反向依赖，也不代表整个 P0-4 已完成。

## 本批进度：Agent 五工具纯输入校验（2026-11-29）

P0-4 和 Local/Server Tool Registry 候选的纯 predicate 子项迁移至 `src/shared/agent-tool-input.ts`，四个真实消费模块统一切换，Local 旧 predicate 定义/导出及两条 server → Local executor value import 删除，无 re-export。执行器、扩展工具、授权/错误、plan/schema 和历史数据合同保留；不代表完整 Registry 统一或整个 P0-4 完成。[ADR、Deletion Test、行为边界与验证进度](./07-shared-agent-tool-input.md)。

## 治理任务池

### 已实施子批：资源 HTTP 职责（2026-11-29）

系统图排名 3 / API 路由拆分的 Asset、Material、Upload 子批按方案 A 提取为 `api/resource-handler.ts`：中央删除 24 分支、library 实现和三分页 helper，保留中央认证/事务/锁/审计 owner；错误叶子保持公开构造器身份。其余资源域尚未拆分，本批不代表整个 business-router 治理完成。[ADR、完整路由冻结、Deletion Test 与真实验证限制](./08-resource-http-handler.md)。

优先级表示风险和依赖顺序，不代表已经批准实施。每项都写明证据、前置条件、删除目标和防回归守卫，便于拆成独立 PR/ADR。任务只涉及文档或未来治理动作；本次提交不实现它们。

### P0：先建立可判定的边界和状态读模型

| 任务 | 证据 | 前置条件 | 删除目标 | 防回归守卫 |
| --- | --- | --- | --- | --- |
| **P0-1 Workflow Execution 状态/结果 ownership**：冻结 Execution、TaskRun、NodeRun、Job、Attempt、OutputSlot、OutputCard/CanvasOutput 的映射，并提供 versioned server read DTO | 同一执行由多种状态记录表示；见 [`02-domain-state-contracts.md`](./02-domain-state-contracts.md) 第 6、8 节 | 产品确认用户可见状态、失败/取消/恢复语义；列出 v1/v2 fixtures 和旧 reader | 删除 UI 对底层表/多套 status 的直接拼装；不删除旧列/表 | stale revision、lease loss、worker restart、output commit interruption、promotion 幂等 fixture；旧 DTO 可回滚 |
| **P0-2 Server/Local 写入口封口**：产品入口保持 Server-only，Local adapter 显式只读或仅回归使用 | 根入口是 Server Mode，但 Local service/repository 仍可被旧组件和测试调用；见 [`01-system-map.md`](./01-system-map.md) 的运行边界和重复实现 | 列出所有 Local 调用方、保留期限、迁移触发和 rollback owner；确认旧数据不静默覆盖 | 删除或封存 Local 产品写 facade；不删除兼容读取 | composition-root import guard、read-only marker、旧 localStorage/IndexedDB snapshot/hash/rollback contract |
| **P0-3 测试前置条件与 CI 矩阵**：把 unit/contract/integration/browser 的 pass/fail/skip/reason 变成显式结果 | 全量 `npm test` 混合无服务与 fixture 测试；CI 只跑选择性集合；见 [`03-quality-and-guardrails.md`](./03-quality-and-guardrails.md) | 冻结 PR 必需层级、`DATABASE_URL_TEST`/`.env.postgres`/Chrome/RustFS/Docker preflight 语义 | 删除成片 `ERR_INVALID_URL` 和无原因条件跳过；不删除全量本地回归入口 | manifest + preflight JSON、CI summary、缺环境只能显式 skip、重复测试清单 |
| **P0-4 UI/Server/Provider 导入边界**：先报告再阻断越层依赖和前端密钥 | 当前 `src/server-mode`、server runtime、shared contract 之间存在跨层导入；质量盘点未发现 UI 直接携带 provider key，但没有自动 gate | 冻结允许目录、公开配置白名单、shared contract 例外 | 删除新增的 UI→server/provider/secret 反向箭头；不删除已有兼容路径，先迁移 | AST/no-restricted-imports、`dist` secret scan、server-only import negative tests |

### P1：收敛契约、血缘和可观测性

| 任务 | 证据 | 前置条件 | 删除目标 | 防回归守卫 |
| --- | --- | --- | --- | --- |
| **P1-1 Shared API schema/error vocabulary**：统一 envelope、error code/status/retryable、revision/recovery 字段 | 前端泛型、route validator、多个 Error class 并行；见 [`02-domain-state-contracts.md`](./02-domain-state-contracts.md) 第 4–5、7 节 | 冻结版本兼容、HTTP status、cursor/limit、跨层 error mapping | 删除重复的手写 DTO/错误映射和 `instanceof` 依赖 | versioned schema contract、API/client round-trip、错误矩阵 |
| **P1-2 AssetVersion → Material → OutputSlot lineage**：形成可查询的来源和发布血缘 | Asset、Material、OutputSlot、Canvas/Export/Agent 都保留引用；见 [`02-domain-state-contracts.md`](./02-domain-state-contracts.md) 第 2、6 节 | 冻结来源、版本不可变、promotion/retry/unknown outcome 语义 | 删除重复 payload；保留不可变记录和投影引用 | lineage invariant、checksum/size/mediaType、幂等 promotion/recovery fixture |
| **P1-3 Agent/Workflow recovery projection**：统一用户看到的 lease、checkpoint、recovery、unknown outcome | Agent 与 Workflow 各有 job/lease/recovery 路径；见 [`01-system-map.md`](./01-system-map.md) 的数据流和 [`02-domain-state-contracts.md`](./02-domain-state-contracts.md) 第 6、8 节 | 冻结用户状态与 operational 状态映射、重启和 unknown outcome 规则 | 删除 UI 对两套内部 recovery 表的直接读取 | projection contract、worker restart/lease expiry、禁止未知结果自动重放 |
| **P1-4 Local/Server Review ownership**：定义 decision、approval、checked、published 的边界和引用 | Local、Server、Production review 三源；Server decision 写闭环当前 unavailable | 产品确认首发 Review 能力、审计和跨项目授权 | 删除未使用的旧 review command 或重复 decision ledger | lifecycle matrix、authorization/404、审计事件 contract |
| **P1-5 Logger、request/run/project correlation**：统一服务端、Worker、迁移和存储日志字段 | 约 328 处 `console.*`；Agent 已有结构化事件，其他边界不统一 | 冻结脱敏、PII、保留期、采样和 owner | 删除业务代码散落 `console.*` 与重复 usage/log 记录 | 分层 lint、敏感字段扫描、日志 schema/fixture |

### P2：在运维/产品决策后处理长期成本

| 任务 | 证据 | 前置条件 | 删除目标 | 防回归守卫 |
| --- | --- | --- | --- | --- |
| **P2-1 Conversation lifecycle**：区分 durable message、preview、checkpoint、legacy reply 和 execution artifact | 迁移 022/039/044/050 及多个 UI/Task 投影并存；见 [`02-domain-state-contracts.md`](./02-domain-state-contracts.md) 第 2、6 节 | 冻结 SSE/polling、恢复、重放和消息可见性 | 删除 legacy reply 或重复 preview/checkpoint payload | lifecycle/replay fixture、刷新与断线恢复测试 |
| **P2-2 Production boundary**：以 reference/summary DTO 连接 Plan/Batch/TaskOutput/Review 与通用 Workflow/TaskRun | Production migrations 025–049 与通用 Task/Workflow 共享 project/task 引用但 lifecycle 独立 | 冻结跨域 ownership、首发 Worker、审计和发布状态 | 删除跨域直接写入和重复聚合字段 | cross-domain reference contract、scope/404、迁移 checksum |
| **P2-3 PP V1.1 Linux 与真实依赖发布门禁**：把 Docker/cgroup、RustFS、性能/恢复和真实 Provider 测试做成受控 workflow | `npm run test:pp-v11:linux` 需要 cgroup v2、私有 namespace、特权容器、1.5 GiB 限额和镜像 registry；CI 当前不执行 | 运维提供 LinuxKit/Docker、镜像 digest、PostgreSQL/RustFS、证据目录和清理策略；产品确认发布级别 | 删除发布流程中“环境未知但标绿”的状态；不删除本地轻量测试 | environment.txt、镜像 digest、资源限额、evidence 目录和失败重跑上限 |
| **P2-4 依赖与构建风险门禁**：建立 dev moderate 漏洞、bundle size、migration checksum、配置 schema 的 release decision gate | `npm audit --omit=dev` 为 0；完整依赖树有 moderate；当前无统一 bundle/checksum/config gate | 安全/架构批准接受期限、阈值、例外和发布 owner | 删除无 owner 的 audit/bundle/checksum 例外 | CI 报告、迁移 checksum、配置 preflight、可追踪例外 |

### 首个建议闭环

建议先完成 **P0-1 Workflow Execution 状态与结果的 Server-only 读模型闭环**：先冻结映射和历史 reader，再增加 versioned DTO；前端双读仅用于诊断，稳定后切换；保留旧列/表和回退路径，不自动重放 unknown outcome。验收条件是刷新、Worker 重启、输出恢复和 promotion 后，页面能用一个 DTO 得到一致状态，历史 Definition/Execution 仍可读，失败可恢复，旧读路径可回滚。

## 测试、CI 与环境基线

以下结果来自来源盘点和本整合工作区；本次没有修改业务实现。

| 检查 | 当前结果 | 解释 |
| --- | --- | --- |
| `npm run typecheck` | 通过（来源盘点 Node 24.18.0 / npm 11.16.0） | 覆盖 TypeScript/TSX；不是全量脚本类型检查 |
| `npm run lint` | 通过（来源盘点） | 主要覆盖 `src`、`server/src`、`vite.config.ts`；MJS 需额外门禁 |
| `npm run build` | 通过（来源盘点） | 不能证明 API、数据库、浏览器或对象存储运行可用 |
| `npm test` | 失败：476 通过、129 失败、29 跳过 | 失败主要由缺少 `DATABASE_URL_TEST`、`.env.postgres`、HTTP/object storage fixture 或无效 URL 前置条件引起；不能当作本轮文档或业务回归结论 |
| `npm run test:postgres` | 失败/未装配 | 当前未提供 `DATABASE_URL_TEST`，脚本不会自动创建隔离 PostgreSQL；不能把环境缺失归因于代码 |
| `npm run test:pp-v11:linux` | 本轮未运行 | 会创建特权容器和 evidence 文件；需要 AGENTS.md 所述 Linux cgroup v2、镜像 registry、PostgreSQL/RustFS 资源 |
| `npm audit --omit=dev` | 通过（来源盘点） | 只表示生产依赖无已报告漏洞；完整 dev tree 的 moderate 需单独决策 |

CI 当前使用 Node 22，执行选择性契约、浏览器、PostgreSQL/RustFS 和 production build 场景；不执行全量 `npm test`、完整 `test:postgres`、依赖审计、migration checksum 或 PP V1.1 Linux 验收。裸工作区的全量测试和 PostgreSQL 测试受环境缺失影响，不能被包装成“全量通过”。

## 本次整合验证与交付边界

本次只应包含四个文档文件：本 README 和三份来源盘点。验证至少包括：

- `git diff --check`。
- 文档相对链接存在性检查；锚点需与目标文档标题可对应。
- Mermaid fenced block 成对、Markdown fenced block 成对，表格和链接无明显截断。
- 可行时复跑 `npm run typecheck`、`npm run lint`；它们验证源码基线，不证明文档或外部 fixture 可用。

2026-11-29 在原整合 worktree 复核：`8b8a25e` 仅新增四份文档，与最新 `origin/main` 的合并基准差异仍只有该目录；`npm run typecheck`、`npm run lint`、提交范围的 `git diff --check` 通过。四份文档的相对链接目标与 Markdown 锚点、代码行号范围、反引号及波浪线 fenced block、表格列数和 Mermaid 基本结构均检查通过；该检查不等于 Mermaid 渲染验收。未复跑全量 `npm test`、PostgreSQL 或 Linux 验收；前述环境缺失和已报告失败保留，不标记为通过。

没有修改业务实现、`package-lock.json`、迁移、localStorage/IndexedDB 数据或 CI 配置。任何核心数据结构迁移、大规模目录移动、框架/部署拆分、Local 删除、真实 Provider 接入和发布门禁升级，都需要先提交独立方案并由协调者/产品/架构批准。

## Item23：资源分页执行 owner（2026-11-29）

资产与素材追加分页统一同步互斥及 epoch 失效合同，删除两份旧执行体；列表、cursor 与路由状态仍由 Workspace 持有。[ADR、调用方与验证范围](./09-resource-pagination-owner.md)。上传恢复、Canvas 和全局 library 留待独立现查，不代表整个 Workspace 治理完成。

## Item24：项目素材上传恢复 owner（2026-11-29）

上传、取消与检查完成共享同步互斥 owner，删除 Workspace 的执行体和 JSX 恢复旁路；文件/列表/路由状态仍由 Workspace 持有。[ADR、冻结合同与实际验证](./10-upload-recovery-owner.md)。Canvas 保存/文本资产 attempt、Workflow runtime 完整依赖和状态裁决、全局 library、上传离开/超时策略留待独立批次；本批不代表完整 Workspace 或 Workflow 治理完成。

## Item25：项目 Agent Trace HTTP（2026-11-29）

项目执行追踪独立 HTTP handler 完整接管功能开关、查询与路由分派，删除中央旧正文；身份、单连接读取、事务和 denial audit 继续由中央负责。全局 Trace 与 Canvas/Workflow 状态不合并。[ADR、冻结差分与证据限制](./11-project-agent-trace-http.md)。

## Item26：Canvas Output HTTP

[窄实施规格与本地部分实施状态](./12-canvas-output-http-spec.md)。完整 handler 已迁移；有效UUID的40组分支差分通过，独占PG Phase B 13通过/3媒体环境跳过，typecheck/lint/build通过；未提交，待独立复审。见记录末尾最新验收补充。

### Item30 PG preflight 子项

P0-3 部分收口：现有 phase09 入口每次（含 resume）先验证显式 DATABASE_URL_TEST 或既有 .env.postgres fallback 的只读 SELECT 1；缺失/不可达返回稳定失败码，CI 接入注入合同与真实 PG 探针。详见 [ADR 补充](./05-phase09-regression-kernel.md)；完整环境矩阵、skip 门禁和 required CI 决策仍开放，不新增 manifest 第二权威。当前仅本地可审，待 PR/独立复审。

Item30 [测试责任矩阵及验证边界](./14-test-responsibility-matrix.md)：静态可达、CI声明与实际结果分别记录，不维护第二执行清单。
CORS 配置收敛本地实施与独立日志任务池：[14-storage-cors-owner.md](./14-storage-cors-owner.md)。

## Item34：UI 文档权威归一

已收敛 [当前设计系统 owner](../../design-system/README.md)，P06 App/Local 消费者和截图记录保留为明确历史引用；不再以旧 App 为 future modal shell 基线。本批仅文档，待独立 PR 审查，不代表全 UI 治理完成。Button variant/legacy class 的本次替换候选已由 Item34 浏览器基线否决；认证 Input 候选未调查；实施前核实消费者、CSS 层叠、键盘/焦点/窄屏/状态及真实浏览器视觉基线，不能以静态相似或历史验收替代。

Item35 图片读取失败有界恢复与验证边界见 [图片读取恢复 owner](./15-image-read-recovery-owner.md)。

Item40 / Issue80 私有草稿 Output：Owner 已批准本人访问合同，采用同一授权规则接通保存、Worker 和既有控件；本次补旧普通任务有证据的兼容、可取消取景与原模型/pointer验收；候选及验收边界见 [ADR16](./16-private-canvas-output.md)，仍需独立复审，不自动合并或关闭 Issue。

Item55：[配置读取生命周期与同一Runner运行期撤权回归](./22-configuration-ownership-screen.md)。定向调查不等于全配置治理；保留逐任务授权，不新增启动缓存或浅配置抽象。

身份 API 的字段需求、历史契约与验证见[登录会话读取的字段归属](./29-authenticated-session-fields.md)。
Workflow 提交与重放的事务授权、锁与兼容边界见[任务重放与创建](./30-workflow-job-admission.md)。
[ADR-032：三条 HTTP 分支的 JSON 对象解析、基线与剩余范围](32-request-body-parsing.md)（待独立复审）。
[ADR-034：响应体中断、写入收据与本阶段暂缓依据](34-json-read-interruption.md)（本地待独立复审）。

[Workflow 编辑准入与保存后刷新 ADR](workflow-canvas-refresh.md) 记录真实调用方、基线差分和本地验证。

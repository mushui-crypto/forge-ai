# P0-02D｜七项硬性门禁与证据复用

所有负责人均为建议的责任角色，待指定具体人。Partial 指既有证据可用于实现判断，目标适用性待核对。Not Tested 指目标演练未执行。目标验证整体 Blocked。

| 门禁 | 既有证据与环境 | 适用性差异及最小补证 | 目标结果 | 风险与建议负责人 |
| --- | --- | --- | --- | --- |
| AssetVersion 不可变 | [P0-02C 固定版本与权限回归](../p0-02c-mvp-recovery/06-test-evidence.md)，隔离 PG | 核对目标构建和迁移校验和；新合成版本读取与 API 重启后读取 | Partial | 迁移或构建漂移；数据／API |
| PostgreSQL / RustFS 完整性 | [B2 表、对象指纹](../p0-02b-image-promotion/pr-b2/05-data-integrity.md)，隔离 PG/RustFS | 核对目标配置、桶权限和持久化；一次受控失败对比版本、引用、Receipt、对象 | Partial | 数据与对象边界不一致；数据／存储 |
| Receipt / 请求幂等 | [B2 同键与重启](../p0-02b-image-promotion/pr-b2/04-recovery-and-idempotency.md)及 [P0-02C 卡片回归](../p0-02c-mvp-recovery/06-test-evidence.md)，隔离 | 核对目标构建、代理行为；一次同键重放核对原版本、单条收据和零新派发 | Partial | 代理重试及差异导致重复；API |
| 用户和项目权限 | [P0-02C 角色及跨项目回归](../p0-02c-mvp-recovery/06-test-evidence.md)，隔离 | 核对目标身份与代理；一个跨项目读取／提交拒绝对照 | Partial | 目标身份或网络边界漂移；鉴权／部署 |
| Worker 资源和故障隔离 | [B1 正式 OOM](../p0-02b-image-promotion/pr-b1/04-test-evidence.md)、[B2 窗口](../p0-02b-image-promotion/pr-b2/02-failure-window-probe.md)，隔离 Linux/systemd | 核对实际 UID/socket/unit/cgroup 层级、资源限额和日志；故障时健康与只读可用。复用既有 OOM 试验 | Partial | 共享进程或资源配置可能破坏隔离；部署／Worker |
| 管理员 CLI 安全恢复 | [P0-02C 正式 CLI 隔离演练](../p0-02c-mvp-recovery/06-test-evidence.md) | 目标等效环境验证专用 API 排空、禁止自动重启、拒绝条件、审计归档和恢复后重放 | Not Tested | 目标进程管理及 latch 无法安全解除；本机管理员 |
| 紧急停用、恢复与回滚 | [L2 停用设计](../image-promotion-v1-mvp-production-release-gate.md)，源码只有失败关闭证据 | 目标等效环境演练实际开关、所有副本、已验证在途请求、只读路径、恢复及版本回退 | Not Tested | 部分副本仍接单或回退伤及数据；发布／值班负责人 |

PR-A [原始隔离矩阵](../p0-02b-image-promotion/04-gate-matrix.md)和 B2 的窗口、原生像素计算 OOM 结论原样保留。

## 2026-11-17｜Mac 目标等效夹具补证

上表保留首次审计的观察点。以下分别标记本轮通过的验证范围与最终部署仍缺的证据。来源均为 [本轮结构化证据](evidence/mac-fixture.jsonl)。

| 门禁 | Mac 夹具结果 | 最终部署 |
| --- | --- | --- |
| AssetVersion 不可变 | Passed，固定版本可读、原地更新被拒 | Partial，构建、迁移与配置等效性待确认 |
| PostgreSQL / RustFS 完整性 | Passed，503 前后 13 张项目表和对象键、长度、SHA-256 一致 | Partial，存储与部署配置待确认 |
| Receipt / 请求幂等 | Passed，恢复及 API 重启后的同键回放固定版本，零重复派发和写入 | Partial，目标代理待核对 |
| 用户与项目权限隔离 | Passed，跨项目固定版本读取和图片提交均 404，无业务写入 | Partial，目标入口和身份映射待核对 |
| Worker 资源与故障隔离 | Passed，正式 unit、生效父组与活跃 decoder 限额证据、独立 API 和受控监控故障的安全锁定 | Partial，最终部署拓扑和有效资源边界待核对 |
| 管理员 CLI 安全恢复 | Passed，原 latch 原子归档和审计、复原后 201、同键回放 | Partial，夹具 API 无自动重启控制器；目标管理器行为仍待核对 |
| 紧急停用、恢复与回滚 | Partial，单副本常规 Output 走通 ingress 停启与 API socket 配置回滚。未实测 Output Card 停用、已有在途写入、跨构建回退 | Partial，实际发布布局与回退候选尚未提供 |

## 2026-11-17｜收尾结果

本轮重复执行夹具 runner 的必要恢复和停用验证，并补齐 Output Card 与实际在途 Worker 请求。历史记录仍可按[原始 Case ID](03-smoke-test-evidence.md#原始运行的-case-id-与定位)复核。下表事件来自[本轮机器证据](evidence/closeout-fixture.jsonl)。

| 硬门禁 | 最终夹具结果 | 事件与适用范围 | 正式部署 |
| --- | --- | --- | --- |
| AssetVersion 不可变 | Passed (Isolated Fixture) | `l2.immutable`，固定版本读取 200，存储层拒绝原地更新 | Partial，核对迁移和构建 |
| PostgreSQL / RustFS 完整性 | Passed (Isolated Fixture) | `l2.disabled`、`l2.inflight`，13 张表及独立桶指纹，固定版本读取 | Partial，确认桶边界、持久化及目标存储配置 |
| Receipt / 请求幂等 | Passed (Isolated Fixture) | `admin.data`、`l2.card.restored`、`l2.rollback`，重放版本一致，零额外派发或写入 | Partial，确认网关和重试行为 |
| 用户与项目权限隔离 | Passed (Isolated Fixture) | `l2.scope`，同账号跨项目 GET/POST 404 且快照不变；既有账号角色证据见上表 | Partial，确认目标身份和入口 |
| Worker 资源与故障隔离 | Passed (Isolated Fixture) | `preflight`、`case:monitor-uncertain`、`l2.inflight`，正式限额、API 隔离、监控故障安全锁定和 decoder 退出 | Partial，确认目标生效资源与配置 |
| 管理员 CLI 安全恢复 | Passed (Isolated Fixture) | `admin.case`、`admin.concurrent`、`admin.audit`、`case:admin-recovered`，单 API 的排空、拒绝条件和一次性审计恢复 | Partial，确认目标副本和防自动拉起 |
| 紧急停用、恢复与回滚 | Passed (Isolated Fixture) | `l2.card.disabled`、`l2.inflight`、`l2.card.restored`、`l2.rollback`，覆盖两种停用、在途失败终态、重放及同构建回退 | Partial，确认目标停用覆盖和批准回退构建；跨构建为静态审计 |

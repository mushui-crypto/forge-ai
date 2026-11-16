# Image Promotion V1.0 MVP Production Release Gate

## 2026-11-17｜当前准入

P0-02D 隔离工程验收 **Completed**，七项硬门禁均在指定夹具内通过，[PR #33](https://github.com/mushui-crypto/forge-ai/pull/33) 已合并。本地开发与功能联调 **Allowed**，可用于 P0-03。

普通 Workflow Output 与已确认的 Output Card 共用服务端图片校验路径。本地联调使用 Linux API 和已装配的隔离 Worker，`FORGE_PROMOTION_WORKER_SOCKET` 指向可访问的绝对 Unix socket 路径。宿主 macOS API、缺失或不可达的 socket 继续对新图片资产化返回受控错误。会话、项目权限与 Worker 隔离继续适用。

L2 正式生产发布 **Pending Deployment**。按[核对清单](p0-02d-l2-acceptance/08-production-deployment-checklist.md)验证目标配置等效性，记录正式发布授权后才可开放生产流量。下方保留原始门禁决策与证据快照。

2026-11-16。V1.0 的发布目标为 **L2 MVP Production**。Image Promotion 当前为 **Pending L2 Gate Review**，本次证据快照的发布决策为 **No-Go**。P0-02C **Completed**，见已合并的 [PR #30](https://github.com/mushui-crypto/forge-ai/pull/30) 和[基线 CI](https://github.com/mushui-crypto/forge-ai/actions/runs/43897596196)。P0-02B 严格生产验收和 P0-02C 受控内测记录分别保留原始证据、测试缺口及历史结论。 [P0-02B 门禁](p0-02b-image-promotion/pr-b2/06-acceptance-matrix.md) · [P0-02C 门禁与证据](p0-02c-mvp-recovery/05-mvp-release-gate.md)

## 发布等级

| 等级 | 适用范围 | V1.0 状态 |
| --- | --- | --- |
| L1 Personal | 个人开发与隔离验证 | 现有验证范围 |
| L2 MVP Production | 面向早期用户的正式发布 | 目标等级，待评审 |
| L3 Scale Production | 规模化商业运营 | Deferred |

## 硬性门禁

| 要求 | 可复用证据 | 本次 L2 判断 |
| --- | --- | --- |
| AssetVersion 不可变 | 固定版本读取和拒绝原地更新通过 | 复用，确认目标使用同一版本和已验证的迁移基线 |
| PostgreSQL / RustFS 数据完整性 | 已比对失败前后行、引用、对象 Key、长度及 SHA-256 | 复用事务与故障证据，核对目标 PG/RustFS 配置和一次正常及失败烟测 |
| Receipt 和请求幂等 | 同键重放、API 重启后读回及卡片原键重试通过 | 复用，目标烟测核对同一固定版本及单条收据 |
| 用户与项目权限隔离 | 角色、撤权及跨项目访问拒绝通过 | 复用，目标确认授权配置及跨项目拒绝 |
| Worker 资源隔离 | 正式 ingress/broker/decoder、独立 cgroup 和真实内核 OOM 已验证 | 复用 OOM 证据，目标核对 UID、socket、沙箱、cgroup 层级、有效配额、零 swap 和启动限频 |
| 管理员 CLI 在目标环境安全恢复 | 隔离环境已验证拒绝条件、API 停稳、单次归档、审计与恢复后请求 | **Not Tested**，目标须验证排空、身份、停止和恢复服务、审计以及恢复后读写 |
| Image Promotion 可安全停用或回滚 | 代码在 socket 未配、不可达或验证失败时关闭图片写入；仍需演练 | **Not Tested**，目标须演练停用、核对在途事务和回执，以及安全恢复 |

既有隔离验证支持前五项的实现判断。复用时须确认目标构建、迁移和相关配置与已验证边界相符。任一硬性条件失败、缺少适用证据或出现权限越界、数据破坏、重复提交，均为 No-Go。 [P0-02C 实测](p0-02c-mvp-recovery/06-test-evidence.md) · [正式链路与部署配置](c02-04b-promotion-implementation.md)

## L2 可接受风险与降级

| 风险和证据状态 | 影响范围 | 降级措施 |
| --- | --- | --- |
| 故障短窗口探针覆盖 Partial，原缺口 Not Verified | 单次 OOM 至清理的短时服务表现 | 记录现有缺口；验证故障后主 API 健康、授权只读和存储完整性，异常触发停用 |
| 原生像素计算期间 OOM Not Tested | 解码内部故障行为尚未细化 | 保留独立资源隔离、超时、失败关闭和管理员恢复 |
| 执行中取消 Deferred | 离开页面或断开连接后，已有任务可继续 | 保留原截止时间，界面提示检查结果并使用原键核对 |
| 自动恢复 Deferred | 不确定故障期间图片处理可能返回 503 | 保留 latch，按已验证的管理员流程恢复，持续异常时停用图片资产化 |
| 完整高并发压测 Deferred | 未知高负荷下的排队延迟和容量 | 早期用户范围，显式并发上限和资源配额；达到上限时限流或拒绝 |
| 多区域容灾 Deferred | 单站点故障期间功能可能不可用 | 暂停相关写入，使用目标部署已验证的备份和恢复流程 |
| 企业级 SLA Deferred | 无规模化可用性或恢复时限承诺 | 记录告警和恢复负责人，向早期用户说明可用范围 |

## 最小目标验证

使用经批准的目标等效环境和合成 PNG/JPEG，记录构建 SHA、配置指纹、请求 ID 和验收人。已有证据足够的场景只核对适用性。只有当前缺失的目标条件才进入以下验证，无需重启 OOM 试验阶段。

1. 核实目标 PG/RustFS、鉴权、专用 UID、socket、unit 和实际 cgroup 限制。
2. 提交一个合法图片 Output，读取固定 AssetVersion 和对象内容。
3. 在隔离目标等效实例复现一次失败，核对版本、Receipt、对象和引用无部分提交。
4. 同键重放成功请求，核对原版本、单条 Receipt 和零重复派发。
5. 通过不同项目的账号或作用域尝试读取及资产化，验证拒绝且无写入。
6. 在目标等效装配验证 CLI 拒绝活动进程，按流程排空后恢复，保留审计并确认新请求成功。
7. 演练紧急关闭和恢复，检查关闭前已进入事务的请求与回执，以及关闭后新图片请求的失败行为。
8. 关联合成请求的 HTTP requestId、Worker taskId、Invocation ID、退出原因和审计。保存必要摘要。

### 停用和恢复演练

先记录已批准的生效配置及对应版本。紧急停止目标实例的专用 ingress 可阻止新的媒体验证；持久停用方案可在部署配置中移除所有 API 副本的 `FORGE_PROMOTION_WORKER_SOCKET`，按部署流程使配置生效。两条路径都需要目标演练。覆盖普通 Output 和 Output Card 的新图片提交；已有 Receipt 可回读，已经完成验证的在途请求可能继续提交，须排空并核对固定版本、收据和对象。确认健康、文本和既有资产读取仍可用。

恢复时确认原配置、服务身份、沙箱及限额，存在 latch 时使用 P0-02C 管理员流程。恢复后提交一份新合成图片并同键回放。回滚遵循目标已验证的配置和版本，保留已提交版本、Receipt 和对象。 [管理员 CLI](p0-02c-mvp-recovery/02-admin-recovery-cli.md) · [媒体适配器](../../../server/src/modules/workflow-runtime/promotion-worker.ts)

## 决策记录规则

- **Go** 适用于全部硬性项通过且获批的 L2 用户及容量范围。
- **Conditional Go** 同样要求全部硬性项通过。批准记录必须写明用户范围、并发限制、资源配额、故障恢复负责人、紧急停用方式和风险接受记录。记录应包含批准人、日期、适用版本及复查或撤销条件。适用范围仅限该记录的早期用户。
- **No-Go** 适用于硬性项失败或证据仍不足。本次未提供目标实例及其验证记录，重点待补目标部署适用性、CLI 恢复、停用与恢复。批准人、用户范围、并发、配额和负责人留待独立评审填写。

本次交付为门禁策略和评审记录。生产开关、部署及发布授权遵循独立审批。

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

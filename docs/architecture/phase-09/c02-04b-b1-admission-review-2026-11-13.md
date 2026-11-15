# C02-04B B1 开发准入复审与接线准备

> **历史准入复审：** 下方 Blocked 是 B1 复审时的状态。后续 B1 已获开发准入，C02-04B 开发已关闭，生产发布仍阻断。见 [Phase 09 状态总表](acceptance-status-2026-11-13.md)。

2026 年 11 月 13 日，Asia/Shanghai

## 产品决定与复审结论

产品负责人通过本轮指令《P09-C02-04B B1 门禁阶段调整与开发准入》批准调整 P0-02。原阶段为 B1 开发准入 P0，现由 C02-04B 集成验收承担，仍是 P0，仍为 Not Verified。独立 Vultr Worker 环境缺少可确认的 FORGE AI Server API。待业务接线完成并有可核验的真实 API 实例，分别在带任务 Worker 崩溃和 decoder 256 MiB cgroup 内 OOM 期间，证明 GET /api/v1/health 持续可达。采集基线及逐次 HTTP 状态、延迟、超时与连接失败，和故障、退出、清理、主 API 实例与重启状态对齐。服务故障期间的真实可达性风险尚未关闭。

**B1 保持 Blocked，未标记 Approved for Development。** 原计划的媒体消费者准入仍有缺项。Media Worker Accepted，C02-04B Blocked，D1 未关闭，E1-A Accepted / Closed，G03 Planned。已验证的 Worker 资格继续有效。

| 复审项 | 结论 | 依据 |
| --- | --- | --- |
| S01–S03 硬隔离、生命周期、媒体边界 | 沿用已验收 | [最终资格矩阵](d1-evidence/c02-04b-runtime/final-gaps.md)及其 30+2、正常格式、结构、边界与异常原始记录 |
| S04–S05 进程身份、有界准入 | 沿用已验收 | 独立 UID、socket peer UID、单 decoder、饱和和隔离锁拒绝。正式 API 身份、授权及业务配额留业务验证 |
| S06–S08 解码完整性、恢复、可观测性 | 沿用已验收 | 完整像素解码、异常后恢复、内核与单调时间日志。正式对象来源绑定和数据库收据留业务验证。P0-02 按本次调整执行 |
| P0-01 监控不可用 | Pass | [启动前拒绝、运行中整组终止、隔离锁及恢复](d1-evidence/c02-04b-runtime/b1-monitor-final.json)，本轮未复测 |
| P0-02 主 API 健康请求 | Not Verified | 集成验收 P0。[环境盘点](d1-evidence/c02-04b-runtime/b1-environment.txt)与[前次补证](d1-evidence/c02-04b-runtime/b1-p0-supplement-report.md)保留 |
| D1 媒体消费者最小准入证据 | 部分通过，仍有 Not Verified | 见下节 |

## 其余原准入条款

[原 B1 条款](c02-04-workflow-results-asset-integration-plan.md)要求已提交媒体对象缺失或损坏拒绝、读取后撤权拒绝、代表性候选换主恢复且无重执行、暂时不可读保持 blocked/unknown 且无付费重调。已有 [D1 证据](d1-implementation.md)覆盖真实 PostgreSQL/RustFS、对象缺失拒绝、同身份换主恢复和 Executor 不增加。FIX-01 使用真实对象、受控 GET 超时，证明保持 recovery_blocked，Executor 调用为零。

[DP-05 并发测试](../../../scripts/p09-d1-fixes.test.mjs)先阻塞 SQL 读取，并断言撤权排在该读取之后。既有记录覆盖撤权后的新请求拒绝，缺少在媒体 GET 期间撤权后，完成读取也不得返回成功或交付字节的直接证据。[D1 修复记录](d1-fix-verification.md)明确列出该缺口。源码已有 SHA 和长度检查，已找到真实对象缺失和损坏夹具解码证据，尚未找到已提交对象真实内容被替换后经媒体消费者读取拒绝的直接端到端记录。下一次准入补证可在现有 D1 消费者、隔离测试数据库和对象桶内针对这两个场景执行，无需先实现 Promotion。若事务锁令撤权无法在 GET 窗口生效，应记录真实顺序和结果，由负责人核对冻结条款。

## 接线前检查

- Server API 在 Node 进程提供 HTTP。正式启动器可装配既有 WorkflowScheduler 与 Agent 轮询。独立 Worker 在 Vultr Linux 以 Unix socket、低权限 Worker、broker 和 decoder cgroup 运行。Mac Docker 的 Linux 内核边界不能沿用 Vultr 资格。
- 本地发现 loopback 绑定的 PostgreSQL 17 和 RustFS 专用测试容器。对 PostgreSQL 执行 pg_isready 得到接受连接，RustFS 的 /health 返回 HTTP 200。另有 R3 专用实例处于运行状态。本轮只探测现有服务，未做带凭据的数据库或对象读写。未来专项应复用测试装配创建独立 DB 与桶，避开现有运行数据。
- Text Promotion 的 POST 路径经 Session、CSRF 和 asset.write 授权，在同一 PostgreSQL 事务查成功 Attempt 和 committed Output，以 advisory lock 和 command_receipts 处理幂等，落 Material、AssetVersion、关联、来源和审计。保留 Text 收据命名空间及响应。E1-A 维持独立。
- 当前 Vultr socket 仅接收资格夹具的 mode/taskId。Worker 入口校验 peer UID，现配置只接受 root 或 Worker UID。Mac 无法直接消费此 socket。此前私网 SSH 只用于受控验收管理。未验证任何正式媒体传输协议或身份。

## 最小正式接入方案待批准

优先使用同机 Linux 集成环境。以专用非 root API 身份运行真实测试 Server API，绑定 loopback，和 Media Worker 分属独立资源组。API 到 Worker 仅使用本地 Unix socket。现有资格 socket 保持隔离。正式 adapter 需要明确授权的专用入口，只允许预配置 API UID，并校验 peer 凭据。broker 的 Worker UID 边界及 decoder 限制沿用既有配置。Mac 本地使用现有 PostgreSQL/RustFS 做业务契约开发，隔离解码和完整端到端在 Linux 集成环境验证。

若确需 Mac API 调用 Vultr Worker，另行批准仅走既有私网 SSH 的专用受限身份与单用途代理。该代理只转发有界的正式验证请求到本地 Worker socket。身份需限定命令和权限，禁止通用 shell、任意转发或 root 凭据复用。请求不得携带任意路径或 URL。当前未配置代理、SSH 身份、端口或网络规则。

拟定调用链为现有显式 Output Promotion 入口 → 授权和服务端来源解析 → 私有对象有界读取及 SHA-256/长度核对 → Worker 独立完整解码 → 短 PG 事务内复验会话、权限、源身份、对象可用状态和配额 → 复用并 pin 已提交媒体 Material → 创建不可变 AssetVersion、来源关联和 Promotion Receipt → 由现有数据库约束支持重试及回溯。

Worker 内部契约应绑定请求 ID、Output/Material 来源、预期 SHA-256/长度/MIME 和策略版本。回执携带同一身份和实际校验元数据，失败返回有界错误码。Worker 只在受控 decoder 完整成功并确认清理时返回 verified。不可用、超时、隔离锁、身份或来源不符时失败关闭。业务事务以数据库收据为权威，继续保持 30 秒执行与最多 2 秒清理。与删除和清理串行化，使用已提交对象，避免长 PG 写事务持有对象网络 I/O。正式接口启用前须证明单一发布路径，现有 D1 解码不得作为回退。

本轮只追加治理与审查文档。没有重跑 P0-01、实现 PNG/JPEG 业务代码、部署、修改网络、提交、推送或合并。

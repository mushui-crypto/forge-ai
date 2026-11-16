# P0-02B PR-A｜现状审计

2026-11-16。基线 `e570db15a47f5aa4b3767b7cc538e8ff08cddd00`，[W01 #24](https://github.com/mushui-crypto/forge-ai/pull/24)、[W02 #25](https://github.com/mushui-crypto/forge-ai/pull/25)、[W03 #26](https://github.com/mushui-crypto/forge-ai/pull/26) 已合并，[基线 CI](https://github.com/mushui-crypto/forge-ai/actions/runs/43879797687) 成功。采用独立 worktree。工作状态为 PR-A In Progress，Image Promotion 生产发布 Blocked。

## 实现与证据

| 问题 | 代码与结论 | 已有测试及其范围 |
| --- | --- | --- |
| 1. 图片类型 | D1 已提交、项目内、私有对象引用绑定的 PNG/JPEG。读取校验来源、长度、SHA-256 和 MIME。完整 decoder 校验 PNG CRC、单帧、边长和像素数，核对解码尺寸。专用路径也支持 Text，走独立事务逻辑。见 [promotion.ts](../../../../server/src/modules/workflow-runtime/promotion.ts#L111)、[image-decode.mjs](../../../../server/src/modules/workflow-runtime/image-decode.mjs)。 | D1 PNG/JPEG 存取和 C02-04B 篡改、跨项目、非法 slot 拒绝。 |
| 2. 是否独立进程 | API 在 Linux 通过绝对路径 Unix socket 发送协议入参及字节。正式 ingress 验证 API UID，转发 broker，启动 decoder unit；wrapper 再启动实际 Sharp 解码子进程。见 [适配器](../../../../server/src/modules/workflow-runtime/promotion-worker.ts#L12)、[runtime.py](../../../../scripts/p09-media-worker/runtime.py#L169)、[decoder.mjs](../../../../scripts/p09-media-worker/decoder.mjs)。 | 既有 C02-04B 正式集成记录与 L1 协议测试。 |
| 3. 内存限制 | decoder 256 MiB / 32 PID，父 slice 512 MiB / 96 PID，零 swap。decoder unit `OOMPolicy=kill`，30 秒执行、2 秒清理，Restart=no。API 适配器 32 秒超时。见 [decoder unit](../../../../scripts/p09-media-worker/units/forge-media-decoder.service)、[slice](../../../../scripts/p09-media-worker/units/forgemedia.slice)。 | 历史资格验证；本轮在自有 cgroup 层复核同名资源限制。 |
| 4. Linux cgroup | broker 在放行前验证 Linux cgroup v2 有效配置，轮询资源、任务状态和断连，异常时执行限时清理，清理不确定保留 latch。D1 生成阶段另有自身的 [media-isolation.ts](../../../../server/src/modules/workflow-runtime/media-isolation.ts)，本轮仍走它进行素材装配。见 [runtime.py](../../../../scripts/p09-media-worker/runtime.py#L228)。 | 历史资格测试覆盖边界、超时、取消、进程清理。 |
| 5. OOM 识别 | 内核 `memory.events` 和 systemd unit result 可区分 OOM 与普通终止。正式协议将此类失败折叠为 `unavailable`，API 返回 `503 MEDIA_WORKER_UNAVAILABLE`。见 [映射](../../../../scripts/p09-media-worker/runtime.py#L211)、[API 分类](../../../../server/src/modules/workflow-runtime/promotion-worker.ts#L38)。 | 历史资格入口的真实 OOM Partial；本轮叶 cgroup 内核计数实测见证据。 |
| 6. 主 API 存活和可用 | 非 Promotion 路由独立于 socket，`/api/v1/health` 提供 HTTP 探测。健康路由和业务读分别验证，另测 PG。见 [router.ts](../../../../server/src/api/router.ts#L158)、[business-router.ts](../../../../server/src/api/business-router.ts#L446)。 | 历史 Worker Crash 有真实 HTTP 窗口；历史资格 OOM 的 25 个 HTTP 200 均早于 OOM。 |
| 7. 失败后状态 | 核验失败返回 503，事务未进入 Asset 写阶段。原 Output / Run / Attempt / TaskRun 保持既有状态，失败未创建成功 Receipt。冒泡的 timeout、quarantined、unavailable 具不同 API 错误。见 [promotion.ts](../../../../server/src/modules/workflow-runtime/promotion.ts#L30)。 | L1 检查四类故障、既有固定版本和状态指纹。本轮检查真实内核故障关联的业务行和对象。 |
| 8. 自动重试 | API 每个请求派发一次，超时销毁 socket，释放 admission。broker 检查客户端断连；隔离 unit 无自动重启。已有 [Output Operation Recovery](../../../../server/src/modules/workflow-runtime/output-recovery.ts) 处理生成输出的冻结 staging，Promotion 没有该自动恢复任务。 | L1 失败后由测试调用提交，历史 Crash 后正式路径恢复未测。 |
| 9. 人工原命令重试 | 重发原 Output 路径与相同语义及原 HTTP key。直接 Image Promotion 收据键实际使用 Output ID，语义哈希包含材料来源路径相关标识与用户输入；Output Card 使用调用方幂等键。已有收据重放前仍验权限。见 [promotionCommand](../../../../server/src/modules/workflow-runtime/promotion.ts#L67)、[HTTP 入口](../../../../server/src/api/business-router.ts#L451)。 | 既有并发、重启回读与响应 ACK 丢失覆盖。W03 的浏览器原命令恢复针对 Text。 |
| 10. AssetVersion 重复 | 对同一收据域和键，写事务 advisory lock、收据再查和唯一性约束使并发只提交一次。版本、版本 Material 快照、引用、收据及成功审计同事务；目标追加还要求 Revision 匹配。独立 Output Card 命令可能有意生成独立版本。见 [commitPromotion](../../../../server/src/modules/workflow-runtime/promotion.ts#L144)。 | C02-04A 后端断连回滚、版本写失败回滚，C02-04B 并发与撤权，W03 固定版本回读。 |
| 11. 未引用对象 | Image Promotion 只读已有 RustFS 对象并复用已登记的 Material，在事务内增加引用。D1 staging 的对象发布和回收有独立流程。W02 草稿上传 orphan 风险属于另一条写对象链路。见 [promotion.ts](../../../../server/src/modules/workflow-runtime/promotion.ts#L48)、[output-staging.ts](../../../../server/src/modules/workflow-runtime/output-staging.ts)。 | L1 前后字节指纹；本轮同时比对真实桶清单与全量对象 SHA。 |
| 12. 日志区分 | API 派发和失败均含 requestId、taskId、时间及错误类型。错误类型可辨 timeout/quarantine/unavailable，普通崩溃与 OOM 在 API 日志同类。正式 ingress 终态含 taskId，跨 broker、unit Invocation ID、内核事件和清理的关联仍缺。见 [API 日志](../../../../server/src/modules/workflow-runtime/promotion.ts#L50)、[ingress 终态](../../../../scripts/p09-media-worker/runtime.py#L224)。 | L1 四种故障协议日志，真实正式 OOM 的全链路未验。 |

## P0-02A 证据复核

[历史 L1 验收](../p0-02-l1-personal-acceptance.md) 记载正式 Crash 503，644 个 HTTP 200（3 个在崩溃至清理间）、PID 不变且零重启，失败 Output 零收据和版本。真实 PG/RustFS + 测试协议端覆盖超时、隔离锁、不可达及 socket 断连，比较 Output、Material、固定版本、对象和原生成状态，验证人工重提与服务重启回读。D3 Stub 的未知结果同键回放只保留一次派发的应用侧记录，实际供应商账单未核对。

最新 main 保留历史报告，但报告所链接的原始实机 JSONL 与 L1 日志未纳入该 Git 基线。本轮按报告复核覆盖范围，复跑可执行测试；历史实机数字的来源仍是原验收报告。正式链路要求、历史资格入口的局限和短窗口缺口见 [生产方案](../p0-02-decoder-oom-acceptance-plan.md)、[验收矩阵](../acceptance-matrix.md)、[实施计划](../implementation-plan.md)和[风险决策](../risks-and-decisions.md)。

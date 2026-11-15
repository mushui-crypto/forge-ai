# C02-04B PNG JPEG Promotion 实施记录

> **产品验收更新（2026-11-13）：** C02-04B 开发 **Accepted / Closed**，生产发布 **Blocked**。正式 Worker、Mac＋Vultr API、数据库和 Chrome 后续集成已覆盖开发退出条件。下方是实现交付时快照，原未验证项与失败记录保留。现行结论见 [Phase 09 状态总表](acceptance-status-2026-11-13.md)及[现行验收矩阵](acceptance-matrix.md)。

2026 年 11 月 13 日，Asia/Shanghai

**C02-04B In Progress / Blocked for Final Acceptance。** 工作台与正式 Promotion API 已接线。本地业务专项通过。真实 Linux Worker 集成及 P0-02 均为 Not Verified。

## 正式调用链

1. 用户在 Workflow 已提交输出列表中选择 PNG 或 JPEG，填写资产名称并另存。调用既有 POST /api/v1/projects/:projectId/workflows/executions/:executionId/outputs/:outputId/promote。
2. API 核对 Session、CSRF、活跃用户和 asset.write。按项目、Run、Output 与成功 Attempt 解析 committed Slot。Run 可部分失败。媒体来源核对包括 manifest 端口和值摘要、已发布 Operation/Batch、冻结执行快照及可信 binding、Simulation 和 Material 引用。客户端只传所选 ID 和资产编辑字段。
3. 从受控项目对象位置读取 RustFS，限制 50 MiB，以 Slot 和 Material 持久化的长度及 SHA-256 为准。读取和独立解码在数据库事务外执行。真实格式与尺寸需匹配已提交元数据。
4. 在短 PostgreSQL 事务内复验授权、Slot/Material 来源摘要与状态，沿用项目和 Run 预算检查。复用已经持久化的 Material 和原始媒体对象，新增 Asset、Specification、不可变 AssetVersion、版本关联、引用、来源及成功 Receipt 和审计。同事务回滚全部新增资产化记录。D1 已提交的对象和 Material 保持独立可读取。
5. 同项目同图片 Output 的 Receipt 使用现有数据库唯一索引和事务 advisory lock。相同业务参数返回原版本，即便 HTTP key 改变。异载荷返回冲突。重放仍经过授权。Text 使用原收据命名空间与 HTTP 幂等键。

复用原对象意味着 Promotion 不执行额外 PUT。业务存储身份应遵循 D1 的 create-only 及受控删除契约。若存储管理员具备带外写删权限，存储与数据库之间仍存在跨系统时序窗口，不能承诺抵御任意管理员篡改。工作流引用和新增资产引用保护正常清理路径。Promotion 没有单独定义商业配额，不新增数值。

## Adapter 与 Linux 装配

- Linux API 配置 FORGE_PROMOTION_WORKER_SOCKET 指向部署所有的 Unix socket。未配置、路径不可达、响应无效均失败关闭。没有 D1 解码回退。
- 请求是有界 JSON 行后接精确长度二进制，协议 forge-media-promotion-v1。字段为 taskId、sourceDigest、sha256、byteLength、mediaType。sourceDigest 绑定可信项目/Run/Output、快照、binding 和 Material。taskId 是每次校验的关联 ID，持久业务幂等由 PostgreSQL Receipt 提供。接口不接收任意对象 URL 或文件路径。
- 独立低权限 Promotion ingress 通过 socket peer UID 只接受预配置的非 root API 身份。它以固定 Worker UID 转发给原 broker。broker 流式校验精确长度和 SHA-256，沿用已有单 decoder、256 MiB、32 PID、零 Swap、监控、锁和整组清理。专用入口未启用时仍可保留原资格入口。
- 响应回显相同任务与来源身份。verified 包含格式与尺寸，仅在完整解码成功并确认清理后返回。其他状态为 rejected、timeout、quarantined、unavailable。HTTP 分别映射 MEDIA_WORKER_REJECTED、MEDIA_WORKER_TIMEOUT、MEDIA_WORKER_QUARANTINED、MEDIA_WORKER_UNAVAILABLE。API 有界准入饱和返回 MEDIA_WORKER_BUSY。解码监管保留 30 秒预算及最多 2 秒清理。
- Linux 集成前需批准专用服务装配。建立 forge-media-promotion 专用组并让同机 API 身份只获得该 socket 所需权限。专用 unit 的环境文件指定 FORGE_PROMOTION_API_UID。原 broker 需通过专用 unit drop-in 设置 FORGE_PROMOTION_ENABLED=1。原资格 unit、配额及沙箱定义未改。API 绑定 loopback。未在 Vultr 执行装配，未新增代理或公开端口。

## 实测和验收

| 范围 | 状态 | 证据 |
| --- | --- | --- |
| PostgreSQL／RustFS 真实业务 | Pass 8/8 | Mac 上的隔离 Linux 测试容器，真实 HTTP、PG、RustFS 和 D1 真实媒体提交。Promotion 的验证响应来自 test-only Unix socket 协议端 |
| 权限、完整性、状态 | Pass | Viewer 和跨项目拒绝，验证期间撤权阻断最终事务，篡改 SHA/长度和丢失对象均在验证前失败，缺失 Slot 拒绝，失败 Run 的独立成功 PNG 可另存 |
| 事务、幂等 | Pass | 同 Output 并发、参数冲突、版本不可变、触发器注入写失败、客户端超时、丢失已提交响应及 API OS 进程重启，均以数据库结果为准 |
| Worker 错误响应映射 | Pass | 测试端返回 timeout/quarantined/unavailable，数据库无新增正式记录。此项只覆盖 Adapter 和事务行为 |
| Text Promotion 回归 | Pass | HTTP／PG 7/7，真实 Chrome 7 项。类型检查、变更文件 ESLint 和生产构建通过 |
| 正式 Linux Worker 集成 | Not Verified | 缺少已装配正式 ingress 的隔离 Linux 集成环境。真实 PNG/JPEG 解码收据、格式不符、Worker 崩溃、超时与隔离锁，以及整条资产化链路待实测 |
| P0-02 | Not Verified | 需同机真实 FORGE AI 主 API 持续健康探针，覆盖 Worker 崩溃及 decoder OOM。仍阻断最终验收 |
| 图片工作台 Chrome 专项 | Not Verified | 本轮 Chrome 回归覆盖共用工作台的 Text 操作，图片浏览器操作待正式 Linux 环境 |

[业务原始日志](d1-evidence/c02-04b-runtime/b1-promotion-business.log) · [Text HTTP](d1-evidence/c02-04b-runtime/b1-promotion-text-regression.log) · [Text Chrome](d1-evidence/c02-04b-runtime/b1-promotion-text-chrome.log)

本地首轮 D1 测试数据装配偶发既有 decoder 启动监控失败，复跑后业务专项通过。测试还修正了数据库异常预期状态和 API 重启后测试夹具 URL。既有 Worker 安全资格和 P0-01 未复测，测试协议端的成功不计入真实 Worker 资格或验收。

## 修改清单

- server/src/api/business-router.ts、server/src/modules/workflow-runtime/promotion.ts 与 promotion-worker.ts。共用路由、来源检查、独立 Worker Adapter 和事务提交。
- server/src/modules/workflow-runtime/outputs.ts、src/server-mode/ServerModeWorkspace.tsx。安全输出摘要新增 MIME，共用工作台提供逐项 PNG/JPEG 选择。
- scripts/p09-media-worker/runtime.py、scripts/p09-media-worker/units/forge-media-promotion.service、.env.example。正式内部协议、独立 ingress 装配和 API socket 配置。
- scripts/p09-c02-04b-promotion-e2e.mjs、scripts/lib/p09-c02-03-fixture.mjs。真实业务专项及测试端配置。
- 本记录及三份同目录证据链接所列日志。

Media Worker Accepted，B1 Approved for Development，D1 未关闭，E1-A Accepted / Closed，G03 Planned。未部署，未提交、推送或合并。

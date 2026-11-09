# P08.5 实施路线图

本路线以依赖排序，不表示这些功能已实施。按小 PR/可回滚阶段实施；每阶段都保留 Local Demo 与 D1–I1 契约。不要在验收前接入真实用户数据或部署基础设施。

## 推荐顺序

**A → B → C → E → D**。

- A 只提供可运行的 Node/TypeScript API 骨架和安全底座。
- B 建立 Postgres Repository、事务、receipt/journal 和持久 schema；使用开发身份 stub，不开放公网。
- C 在任何真实项目 API 开放前完成认证与 project membership。若外部依赖阻塞，可在 B 期间做接口/威胁设计，但不把 stub 当作生产授权。
- E 先完成 Material 元数据与 S3 上传/下载工作流，Agent/Asset 版本才有持久文件引用。
- D 最后迁移 Agent Runtime/Job Manager，先 Mock 重启恢复，再 TokenBox；首期用 Postgres jobs/outbox + 同 Node worker loop，Redis/外部 Worker 延后。

## 阶段与验收

| 阶段 | 交付物 | 验收条件 |
|---|---|---|
| A. Backend Foundation | `server` TypeScript/API composition root；环境配置校验；结构化日志/request ID；统一错误映射、请求 schema、body/timeout/CORS/security header 基础；health/readiness（不泄漏环境变量）；接口版本 | 本地启动/关闭明确；缺配置 fail fast；不回传密钥；API 错误 contract 稳定；无 VITE secrets；现有 Web build/Local Demo 不受影响；静态 TokenBox handler 整合路径已澄清 |
| B. Persistence | PostgreSQL migrations；Postgres Repository adapter；连接池/事务边界；命令 receipt、Journal/outbox、revision 乐观锁；Repository contract adapter tests；DB backup/restore 操作说明 | Domain ID 不变；一个 DB 写在同一事务提交实体+revision+receipt；相同幂等键重放原结果，不同 hash 冲突；跨项目查询拒绝；历史 AssetVersion/Context snapshot 可读取；migration 可升级并有明确向前/回滚方式（禁止清库） |
| C. Identity & Permission | 认证会话适配；用户/项目成员关系表；权限中间件/政策；actor 从 session 得出；审计基础 | 未认证拒绝；成员权限矩阵通过；跨项目 ID 猜测不泄露资源；模型/对象存储路由都经过项目权限检查；会话撤销/CSRF 策略落实 |
| E. Storage | S3 compatible adapter；Material metadata 表；上传会话/完成校验/短期下载；临时对象状态与 orphan cleanup 的 dry-run | 上传长度/SHA/MIME 校验；对象 key 不受客户端指定；权限校验下载；失败上传不产生正式 AssetVersion；已引用对象不会被清理；可重试 finalize；云端 bytes/hash 与 Material metadata 一致 |
| D. Execution Runtime | 服务器 Agent/Tool Registry；Job/lease/worker loop；TaskRun 与 Invocation 持久化；Task/Workflow/Review 状态协作；SSE 或轮询；TokenBox Provider；重启恢复 | 用户关闭浏览器后任务继续；API/worker 重启后可从安全检查点恢复；pending 外部请求转 unknown 不自动收费重放；pause/cancel/Review 权限生效；Tool schema/project authorization enforced；真实 Provider usage/requestId 与 Run 关联；失败保留证据且有可恢复流程 |

## 不纳入最小范围

**架构建议**：首期单 Node 模块化单体，一个进程可含 API 和受控 worker loop，部署可拆成同镜像不同进程但不拆领域微服务。先不加 Kubernetes、Redis、消息总线、跨区域、多租户计费中心、通用插件平台或实时协作。Redis/Worker 只有当 DB polling、队列吞吐、隔离/扩缩容需求由指标证明时再做 ADR。

## 保持兼容

- D1–I1 已验收的 Service 输入/输出、状态转换和审批行为作为兼容合同；新增传输字段不得改变已有含义。
- 本地 Demo 默认继续走 IndexedDB，云端通过显式数据源选择。不要在 P08.5 初期同时双写两种 Repository。
- P08 的计划 schema、Tool Registry、安全确认、Invocation 和恢复规则复用；只把执行所有者从浏览器移到服务端。
- 所有数据导入保持显式、带校验、可重入、源可回滚；不升级/清空本地数据库。

## 验收流程

每个阶段先执行阶段清单中的合同/集成检查，再跑项目已有 typecheck、lint、build 和适用回归；覆盖无数据、旧本地 Demo、跨项目拒绝、网络中断、重复命令、数据库/对象存储故障。文档审查阶段本身不运行后端/升级数据库/部署环境。以后实施报告必须区分本地测试、真实供应商调用、部署状态和生产证据。

## 交付决策点

- 阶段 A/B 可在开发模式进行；C 完成前不开放云端数据给真实账号。
- E 的 S3 bucket 生命周期、加密、备份/恢复和文件大小限制在真实素材启用前确认。
- D 的真实 TokenBox 执行、费用上限和后台持续运行默认值须产品验收后单独启用。

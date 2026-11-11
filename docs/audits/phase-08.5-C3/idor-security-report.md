# IDOR 安全报告

已实现的通用保护：Project 授权依赖 Session 得到的 userId 和活动 Membership；私有 Project/无权 action 隐藏为 404。资源 resolver 固定 table allow-list，并通过 `project_id + id` 查询；CanvasObject 与 AssetVersion 还要求父 ID 一致，避免用合法 Project 搭配其他 Project 的子 ID。

PostgreSQL 测试验证无成员 Project 返回 404、跨 Scope 资源查询无结果。C2 自身测试已有跨项目成员 API 拒绝证据。

未覆盖为真实 Server 业务请求的 CanvasObject、AssetVersion、TaskRun、WorkflowExecution、Review、Export 和文件下载 IDOR，因为这些路由未实现。resolver 并不自动为其本地 Repository/Service 加锁或包装。不得将此报告解释为全量 IDOR 验收通过。

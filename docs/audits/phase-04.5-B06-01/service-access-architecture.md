# Service Access 架构

`main.tsx → ServiceProvider → appRuntime → 模块 Facade → Service → Repository / IndexedDB`。Provider 注入 controller 而非整个 Service Graph；组件须调用 `useServiceAccess`，在获取连接后使用模块 Facade。实际业务页面目前尚未消费该入口。

Controller 单例支持 `connectExisting()` 和显式 `initializeFresh()`；并发初始化共用 Promise，失败清除缓存以便重试。初始化持全局 Web Lock，DatabaseManager 校验 schema，查询 Project 目录，之后创建 Facade；不支持锁时返回只读错误。Service Graph 和 Facade 按需动态加载。`initializeFresh()` 不能区分首次安装和数据库被清除，调用前需检查备份；普通 open 不会静默重建缺失数据库。

当前 Facade 主要覆盖项目、画布、资产、Run、Workflow、Review 查询以及少量创建和恢复。后续页面接入前还须为表单命令建立适当的 Facade/Adapter，不能让组件直接获取 Repository 或 Service Graph。展示状态转换由 `resultState` 统一承载 Loading、Empty、Error、Success，错误保持 code、retryable、recoveryId。

# 旧 Canvas 业务退役

删除旧调用：Canvas → App → `agent.startImmediate` / `finishImmediate` / `setObjectPresence`；Canvas → App 的旧资产数组、旧任务显示与旧 `onSave`；计时器伪造演示生成结果与旧任务副本回写；Canvas 内旧资产保存与旧任务恢复通知。App 停止在 Canvas 活跃时加载/保存旧资产和执行旧 Agent Store 保存。

没有删除旧文件。现存旧 Agent / Asset 业务文件属于其他未迁移页面，不能在本阶段删除；正式 `canvas-repository.ts` 为新架构且仍有调用方。开发环境白名单可显式清理 Canvas 旧 Key；本轮未清理任何 Key 或 IndexedDB。

独立 Chrome 预置 Canvas 旧 Key 并监控读写：正式页面、对象操作和素材/资产操作期间无访问，原值保持；其他应用 Key 保留。历史脚本仍包含旧 Key 字符串，不代表运行时产品读写。

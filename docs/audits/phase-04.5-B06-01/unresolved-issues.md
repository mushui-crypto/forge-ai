# 遗留问题

1. 旧业务 localStorage 写路径仍在运行。仅标注 deprecated 和禁止新层依赖，尚未实现运行时退役；新旧页面不能被视为已共享数据。本阶段不应标为全部验收通过。
2. 现有 Project、Context、Canvas、Asset、Agent、Workflow、Review、Export 页面均未读取或写入新 Facade。后续按既定顺序接线时，需要逐项完成命令 Adapter、错误反馈、重复提交保护、刷新恢复与项目归属验证。
3. Facade 目前以查询、Project/Canvas 创建和恢复为主，Agent、Workflow、Review、Asset 的完整 UI 命令尚未包装；Export 尚无正式 Build/Export Service。
4. Provider 当前为按需连接；生产页面尚无初始化或只读状态界面。无 Web Locks 时 controller 返回 READ_ONLY，不提供 Service 查询路径。
5. 素材和数据库没有跨设备备份/导入；IndexedDB 被清除或逐出后不能凭本地记录恢复。显式初始化前应先检查备份。
6. 重置工具不能阻止另一个旧 UI 标签在清理后重新写旧 Key。操作前应关闭旧标签。

后续阶段尚未启动。

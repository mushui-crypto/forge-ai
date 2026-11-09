# 未解决问题

1. 资产库页面仍使用旧资产源；Canvas 新建的正式资产不会在该页面展示。按 C3 范围没有启动 Asset 页面接线，因此 C3 的“保留原有保存后查看资产交互、其他模块不受影响”尚未完全满足。
2. Canvas 保存资产时 Asset.source 已关联对象，但原 CanvasObject.references 未同步建立对应 AssetVersion 反向引用。若要求 Canvas 作为任务输入时自动继承新保存的资产，仍需带可恢复语义的跨服务协调；不能声称双向关联已完整。
3. Agent 输出先提交正式 Asset，再经 CanvasService 新建结果对象；跨两项命令未形成专用根 Journal。任务成功但画布写入失败时资产保留并显示错误，页面重试该已存在任务时尚不能自动恢复结果对象。
4. 旧 Agent / Asset / Workflow / Review 等模块仍在其他页面使用旧数据，历史审计脚本仍有旧 Canvas Key；不能把 Canvas 隔离解释为整个旧业务层退役。
5. 本轮 Chrome 在正常关闭后重启已验证；非正常强杀前尚未刷盘的项目选择偏好可能恢复为上一次值。IndexedDB 正式数据和 UI 偏好分别存储。

因此不宣称 C3 完全通过或整个 Canvas 完成；等待用户验收，并保持 C4 / Asset 页面未启动。

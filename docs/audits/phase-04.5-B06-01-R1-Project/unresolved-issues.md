# 遗留问题与边界

1. Canvas、Asset、Agent、Workflow、Review 和 Export 仍是旧业务实现。旧资产按原 Project ID 保存，不会按名称自动映射到新项目；Project 卡显示新 AssetService 的正式资产数，旧资产库尚未接入这一正式数据源。
2. 项目类型、项目级资产规范及 Seed 静态封面引用目前以命名空间字符串保存在 ProjectContext.constraints，保留其他原约束。未来若冻结契约增加专用字段，需要明确版本化方案；本阶段未改变 Project 结构。
3. 当前项目选择写入 UI preference；浏览器拒绝写入时显示提醒，本次会话可继续，但刷新后可能需要重新选择。Project/Asset Service 当前要求 Web Locks，即使只读查询也返回只读错误，页面不会回退到旧数据。
4. 跨标签项目更改会在提交时通过 revision 冲突提示；用户可点击重新读取，表单内容保留。当前不会主动推送其他标签的变更。
5. 浏览器清除或逐出 IndexedDB 后，显式初始化不能恢复已丢失的数据；工作区备份/重新导入仍未实现。初始化入口提示先检查备份。
6. 当前 Project 资产数在加载/重新读取时查询；其他页面未来接入新 AssetService 后需补充变更通知和自动刷新。

本阶段未启动 Canvas 模块接线，未执行旧数据迁移或自动清理。

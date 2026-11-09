# 旧 Project 业务移除

App 中已删除静态 Project 初始列表、`soulPact` 按名称补充逻辑、`loadData` 的项目恢复、`forge-current-project` 读写、项目创建时间戳 ID、项目数组增改及随 App 数据一起保存 Project 的效果。旧 Project 实现没有独立文件可删除；未删除 Asset、Agent、Workflow 或 Canvas 的旧文件。

`forge-demo-data-v1` 同时保存旧资产和导出记录。为保留尚未接线的其他模块，`src/assets/legacy-ui-store.ts` 只向 App 提供该 Key 的 assets / exports，保留其中其他原始字段；仅在旧资产或导出数据实际变化时写回。Project 和 Context 冷启动不会读取该 Key，项目创建、修改、切换不写它。旧 Project 字段不被解析为正式 Project，不按名称或旧 ID 映射，也未删除旧 Key。

旧 Agent/Task 读取在首次访问 Project / Context 时延迟，切换到其页面后仍按原逻辑运行；已运行任务可在导航到 Project 后继续。旧 Canvas 的视觉模板可按正式项目的显式封面元数据显示，但其持久化仍属于旧 Canvas 实现。完整旧业务层并未在本阶段退役。

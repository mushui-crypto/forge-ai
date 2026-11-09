# Workflow Definition 报告

- Definition 列表按当前正式 Project ID 查询；无项目或项目切换时不复用上一个项目的数据。
- 创建和修订保存由 WorkflowService 完成；定义编辑器继续采用节点图和现有 Industrial Creative 样式，支持节点类型、节点增删、边连接与删除。
- 修订创建新 revision，不改写已经创建的 WorkflowExecution 所带的 Definition 快照。
- 跨项目模板通过复制完成：源 Definition 只读，目标项目新建 Definition，节点和边均获得正式的新 ID；没有共享可变 Definition。
- 不支持的契约功能没有通过 UI 伪造；未新增 Definition 归档、删除或额外状态。
- Chrome 已验证 SoulPact 创建/编辑、复制至 Ashfall、Ashfall 中显示复制品；原项目 Definition 不串入目标项目。

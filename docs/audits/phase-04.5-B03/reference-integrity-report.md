# 跨域引用完整性报告

每个独立正式记录带 `projectId`，聚合内记录继承根项目 scope；跨域引用在写入时读取目标聚合并校验所属项目，发现目标缺失或归属不符时拒绝，不修正、不猜测。

| 引用 | 写入校验位置 | 结果 |
|---|---|---|
| Project ↔ Context / GameSpecification | ProjectRepository | 当前 Context、可选 GameSpecification 必须与项目 ID 及 Project 当前指针一致 |
| CanvasObject → Document / Asset / Version / MaterialRef | CanvasRepository | 文档归属、资产/版本所属项目、引用素材存在性校验；拒绝 blob/data 临时 URL |
| Asset / Specification / Version → Canvas / TaskRun / Workflow / Material | AssetRepository | 来源实体项目、Run、Execution、素材与规格快照校验；版本关系限制在同一资产 |
| TaskRun → Task / 快照 / Artifact | TaskRepository | Run 与 Task 项目一致；运行快照独立保存；资产版本、画布对象 Artifact 必须存在且同项目 |
| WorkflowExecution → Definition / TaskRun / NodeRun | WorkflowRepository | Definition revision 和 Snapshot 保留，执行必须关联同项目 TaskRun，节点属于其 Execution |
| Review → TaskRun / WorkflowExecution / NodeRun / AssetVersion | ReviewRepository | TaskRun 必需，其他引用可选且在存在时逐层核对项目和运行关联 |
| OperationJournal → 目标实体 / 收据 | OperationJournalRepository + 共享提交校验 | 目标类型、ID、作用域和同操作权威收据匹配 |
| MaterialStorage Pin / cleanup → 引用 | `createMaterialReferenceChecks` | Pin 要求项目 Journal 声明或真实引用素材；cleanup 扫描 AssetVersion、Canvas 内容、Review 输出及未终结 Journal。发现数据损坏时保留素材并返回错误 |

正式素材检查器由 `createMaterialReferenceChecks` 注入 B02 MaterialStorage。缺少检查器时 MaterialStorage 原有 fail-closed 规则继续有效；测试不再以“永远无引用”的 mock 作为正式接入。

限制：B03 未实现可恢复的跨仓储事务协调器；Task/Workflow/Review 对多个域的同步只保存并验证仓储层记录，不保证多 Repository 同时提交。若 journal / 领域数据损坏或存储被清除，返回明确错误、保留现存记录并等待恢复流程，不静默删除素材或对象。

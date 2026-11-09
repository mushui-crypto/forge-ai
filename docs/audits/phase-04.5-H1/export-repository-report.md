# ExportRepository

正式实现位于 src/infrastructure/repository/export-repository.ts。使用既有 AggregateRow、requireProject、requireAllocated、requireJournal、replay 和 createRow，不建立第二套基础设施。

支持项目分页列表、ID 详情、revision 查询、命令收据查询、状态提交和文件读取。创建重新校验正式资产与版本；垃圾箱及跨项目来源拒绝。固定 ID、actor、创建时间、格式、payloadHash 和 sourceSnapshot 不允许普通更新改写。状态转换使用统一转换表；ready 不可覆盖。文件 Blob、元数据、ready 记录和权威收据同事务提交。

自动化覆盖来源重写拒绝、事务回滚后记录不变、revision 冲突、项目隔离、刷新读取。H1-03 文件生成和故障矩阵亦已完成，见最终浏览器和回归报告。

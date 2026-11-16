# D03-E05 实施审查

基线 `975db6218ca4afb4379aa2aaa277177051af9d61`，E04 合并后的 main，CI 成功。

D03-A 用带版本的 JSONB Draft 及独立、不可变的 Plan Revision 保存发布结果。E02/E03 保留建议生成时固定的 Plan、Brief 和 Workflow 引用，E04 把人工决策与 Draft 增量、成功收据、审计写在同一事务。Workflow、Canvas、Output 和 AssetVersion 的执行身份仍位于 D01/D03-B～D 既有链路。E05 沿用这些引用且不向执行链增加写入口。

旧 E04 成功收据可证明决策人、时间和 Draft Version，但缺少实际新增 Task ID 映射与具体采纳结果。当前 Draft 或相似标题无法证明映射。025 已有单一 `proposal_id`，无法表达多建议、任务替代及删除，因此保留该字段原有意义。既有成功收据 JSONB 可保存增量证据，正式版本 JSONB 可冻结多建议来源，均无需增量迁移。历史记录不回填。

兼容性策略：旧 Revision 的来源读取返回 null；旧已采纳建议在新 Revision 上只标记任务记录不完整；未知任务不推断为 AI 或人工。现有发布和采纳事务、项目权限及读写门禁保留。

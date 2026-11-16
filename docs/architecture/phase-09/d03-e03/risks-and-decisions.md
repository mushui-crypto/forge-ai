# D03-E03 风险和后续决策

- Proposal 的生成时合法性由保存时的固定版本和依赖验证证明。E04 采纳须在事务内重新验证操作者、pending 状态、Draft Version、基准 Plan 和 Brief、固定 Workflow 引用及可用的 Preflight；浏览器返回的差异不能作为权威输入。
- Reserved 是有意的保守状态。无法证明提交或模型结果时，旧请求不自动恢复执行。重新生成是一次新的显式用户动作。
- 025 的历史生命周期随父 Plan 及 Brief 保持既有外键语义。翻页仍需在大量同 Plan 记录时评估索引成本。旧模板 Proposal 不具备 E03 版本标识，不作为 E03 Agent 历史读取。
- 界面显示创建时快照。实时 Draft 冲突提示、采纳、拒绝、Draft 写入和正式发布留待 E04 或后续。模型通道仍限 Fixture，Image Promotion 保持 Blocked。

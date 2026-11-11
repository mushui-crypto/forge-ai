# Permission Policy 报告

`server/src/modules/authorization/policy.ts` 映射 C2 冻结矩阵：Owner 全权；Admin 读取资源并管理项目设置、邀请及 Editor/Viewer；Editor 读取和编辑内容、执行创作操作、创建/下载其 Export；Viewer 仅读取。

Admin 没有内容编辑、生成、所有权转让、删除项目或 Owner 管理能力。Owner 相关管理仍由 C2 Membership service 执行，本策略不重写其规则。测试覆盖四角色对代表性 action 的精确允许集合。

矩阵是可复用策略定义；由于业务路由尚未存在，这不构成这些业务 action 已在运行时被拦截的证据。

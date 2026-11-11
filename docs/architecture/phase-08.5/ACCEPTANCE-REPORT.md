# P08.5-B 最终架构验收报告

审查日期：2026-11-10 \
审查基线：当前工作区；Git `main` HEAD 为 `2d5a337f012e336a0315b159d7f43be9bdd52d85`。P08.5-A/B 的代码仍处于未提交工作区状态，本报告据实际文件与本地数据库记录审查，不表示它们已合并到 GitHub main。

## 结论

**初次架构复核结论（已关闭）：** 原 P1-A/B/C 与连接映射问题在 2026-11-10 Final Closure 已修复。最终实施证据以 [P08.5-B Final Closure 执行状态](../../audits/phase-08.5-B/EXECUTION-STATE.md) 和分项报告为准。

**历史阻断项（已关闭）：** 下文列出当时发现的问题及修复证据。当前 HTTP API 仍未连接 PG Repository，也没有开放云端业务写入；P08.5-B Repository 验收通过不代表认证、权限或生产云端路径已验收。

## 审查结果

| 检查项 | 结果 | 证据与限制 |
|---|---|---|
| Schema 与迁移 | 通过（本地开发数据库） | `schema_migrations` 含 001/002/003，三条 SHA-256 均与当前 SQL 文件一致；迁移器校验 checksum、advisory lock、逐迁移事务。只验证当前本地库。 |
| ID 与 Project 隔离 | 部分通过 | 多数 Repository 查询显式使用 `project_id`，若干关系使用复合外键；Project 根查询及尚未接入 API 的授权仍需单独处理。 |
| 多表事务与 rollback | 通过 | Review `commitDecision()` 在同一事务提交状态、Action 和 Operation；Workflow/Export 组合写入同样保持原子性；均有 rollback 实测。 |
| Revision 冲突 | 通过（已覆盖路径） | Workflow/Review 并发更新只有一个提交；NodeRun 继续由父 Execution revision 作为原子保护边界。 |
| 幂等与并发 | 通过（已覆盖路径） | Receipt、Workflow/Review Operation、Review Action 与决策幂等有集成测试；并发冲突统一标记 `CONFLICT/concurrency`。 |
| 历史快照、归档 | 通过（已覆盖路径） | Definition revisions、Execution snapshot、Export revisions 和删除 Asset 后的历史来源有真实数据库读取验证。 |
| 错误映射 | 通过 | Pool connection/query/transaction/migration 分阶段映射；连接/提交故障注入验证脱敏 cause 与释放。 |
| Workflow/Review/Export 一致性 | 通过（P08.5-B Repository 范围） | 初次复核 P1-A/B/C 已在 Final Closure 修复；详见分项 closure 报告。身份权限与 API 写入仍未实现。 |
| IndexedDB Local Mode 回归 | 通过（本轮自动化套件） | 全量 `npm test` 184/184，连续 3 次。未在本轮重跑浏览器专项矩阵。 |
| 工程检查 | 通过 | `npm run typecheck`、`npm run lint`、`npm run build`、`npm run test:postgres` 通过。PG 测试容器使用后停止。 |

## P08.5-B 缺陷证据与建议

> 以下记录初次复核发现；四项均已在 P08.5-B Final Closure 修复并通过真实 PostgreSQL 测试。测试覆盖见 `docs/audits/phase-08.5-B/{workflow-validation-report,review-validation-report,export-validation-report,database-error-handling-report,integration-test-report}.md`。

### P1-A Workflow 定义图与 Execution 快照缺少权威来源校验

- `server/src/persistence/domain-repositories.ts:82-99` 的 `saveDefinition` 校验 ID/Project/Revision，但不调用 IndexedDB `workflow-repository.ts:21-34,54-55` 的 `validateGraph()`。因此重复节点/边、无效端点或有环的定义可能进入 PostgreSQL。
- `domain-repositories.ts:119-148` 校验 Execution 内部快照不变以及 NodeRun 对该快照的引用，但未读取 `workflow_definition_revisions` 来核对 `(workflowDefinitionId, workflowRevision, definitionSnapshot)` 是否匹配，也未核对 TaskRun 的真实 context snapshot。IndexedDB 实现 `workflow-repository.ts:121-126` 执行这些核对。
- 当前测试只用有效的单节点图和构造快照（`scripts/p085-b-postgres.test.mjs:44-80`），没有证明拒绝伪造/不匹配输入。
- 建议：复用同一领域校验函数或以共享的无存储依赖校验模块提供语义相同的验证；用同库查询验证被引用 Definition Revision、TaskRun snapshot；补充错误图、错误版本、错误上下文、跨 Project 引用测试。

### P1-B Review 缺少领域关联与决策完整性校验

- PG `reviews.save` 主要校验状态、来源字段不可变和状态转换（`domain-repositories.ts:163-182`）；没有验证关联的 TaskRun、WorkflowExecution/NodeRun 的实际关联，也没有校验目标 Asset/AssetVersion 同属该项目、且版本在 TaskRun 快照中。
- `recordAction` 只读取 Review 并校验 TaskRun ID 与决定状态，然后单独插入 Action（`domain-repositories.ts:197-209`）；没有验证 actor 是授权成员，也没有保证相应 ReviewOperation/Receipt 已进入正确恢复阶段。与 IndexedDB `review-repository.ts:73-126` 的检查不同。
- 测试覆盖一个正确路径、重复动作、一个状态冲突与归档，但没有提交错误 TaskRun、错误 Workflow/NodeRun、错误 AssetVersion、无 Action 的终态 Review 等负例（`scripts/p085-b-postgres.test.mjs:93-112`）。
- 建议：把 Review 与 Action/Operation/Journal 的提交语义定义为事务化领域命令，校验活记录及快照；授权由未来服务端 PermissionService 验证，Repository 仍必须保证 Project/引用完整性。

### P1-C Export 缺少来源引用校验与文件元数据语义覆盖

- PG `exports.save` 保持 sourceSnapshot 不变并保存版本历史（`domain-repositories.ts:220-243`），但首次创建未像 IndexedDB `export-repository.ts:51-55` 一样验证 Asset、AssetVersion、Material 属于项目且互相匹配；可保存结构完整但指向不存在/其他来源的快照。
- Blob 暂不入 PostgreSQL 符合阶段约束；但目前 Export PG 测试只验证元数据和状态历史，没有 Blob 存储/下载证明，这属于未实现能力，不应标成已完成导出文件持久化。
- 测试构造可通过的 source snapshot，没有损坏/跨项目来源负例（`scripts/p085-b-postgres.test.mjs:114-135`）。
- 建议：校验来源快照中 Project/Asset/Version/Material 的一致性，或基于可信 AssetVersion/Material 记录构造服务端快照；Blob 持久化保持后续对象存储阶段。

### P2 可靠性补充项

- `workflows.saveExecution` 已在一个原子事务内先写父行、后校验/同步 NodeRun，因此失败会回滚；但已有 NodeRun 更新总是 `revision + 1`，且缺少单独 expected revision。建议在新增并发压力测试时确认不变量后优化。
- `migratePostgres` 与 `withTransaction` 的 pool 获取失败不走统一 `PersistenceError` 映射。把获取连接也纳入错误映射，保持消息脱敏并标注可重试性。
- 当前一个 PG 集成测试覆盖面较广，但无 Domain Repository contract suite；尤其缺 P1-A/B/C 的拒绝路径、不同隔离级别竞态、复合关联越界、幂等不同 payload 并发矩阵。

## ADR-001 判定

ADR-001 对“当前无共同存储端口，不能把 PostgreSQL Repository 当成 IndexedDB 工厂的直接替换”判断正确。最终建议见 [ADR-001-FINAL](ADR-001-FINAL.md)。

## 已验证与未验证边界

已验证：本地迁移 checksum 和记录一致；迁移重跑、PostgreSQL 专项集成、全量 Node 测试、typecheck、lint、build。 \
未验证：生产环境备份/恢复、横向多实例负载、实际登录/成员授权、API 到 PostgreSQL 的端到端访问、云端 Agent Worker、对象存储、IndexedDB 导入。

# Integration Test Report

## Final Closure 增补（2026-11-10）

- 扩展真实 PostgreSQL 测试覆盖 Workflow、Review、Export 领域校验与恢复；这些写入以随机 ID 对真实 PostgreSQL 执行，不以 Mock Repository 替代。
- 故障注入覆盖 connect/query/COMMIT，验证错误 code/stage/retryable/cause、脱敏 message 与连接释放。
- Workflow 覆盖非法图、错误 revision、TaskRun/context 错配、真实跨项目资源、Execution/NodeRun 回滚、并发 revision 冲突和历史快照。
- Review 覆盖错误 TaskRun/Workflow/AssetVersion、跨项目引用、非法状态、原子 `commitDecision`、幂等重放、冲突并发决策与回滚。
- Export 覆盖错误 AssetVersion/Material、跨项目引用、来源不可变、归档和永久删除后的追溯、事务回滚与 revision 冲突。
- `npm run test:postgres`：2 个子测试通过；`npm test` 最终重复 3 次，各 184/184。

此前 P08.5-B 集成记录继续保留在下文。

测试执行结束后填写实际命令、结果和环境。本报告的 PostgreSQL 项必须由隔离的 `forge_ai_test` 数据库真实运行；Mock 不计作 PG 集成验收。

## PostgreSQL 验证覆盖

`scripts/p085-b-postgres.test.mjs` 对随机命名记录执行：空 Schema 初始化及重复迁移、CRUD/Project 隔离、Definition revision 与历史读取、Execution/NodeRun 写入及并发 revision 冲突、Workflow/Review 操作幂等、Review Action 决策/并发重放、Export 状态 revision/幂等/归档、跨 Repository 事务回滚、AssetVersion 永久删除归档后 Workflow/Review/Export 历史引用追溯。

## 结果

| 命令 | 结果 |
|---|---|
| `npm run db:migrate` | 通过；开发库已迁移，显示版本当前 |
| 空白测试库初始化 + 重复迁移 | 通过；测试库首次创建后重复执行无副作用 |
| `npm run test:postgres` | 通过；真实 PostgreSQL 集成套件通过，覆盖三类新增 Repository 的 CRUD、Project 隔离、事务回滚、revision 冲突、幂等并发、归档与历史引用 |
| `npm test` 第一次 | 通过；183 passed，0 failed |
| `npm run typecheck` | 通过 |
| `npm run lint` | 通过 |
| `npm run build` | 通过；Vite 生产构建完成 |
| `npm test` 第二次 | 通过；183 passed，0 failed，包括真实 PostgreSQL 集成套件 |

测试库使用专属 Docker 服务和独立持久卷；集成脚本以随机 ID 插入，不执行 TRUNCATE、DROP 或清库。

如 Docker、端口或 PG 不可用，真实集成测试应报告阻断，不能以测试跳过代替通过。

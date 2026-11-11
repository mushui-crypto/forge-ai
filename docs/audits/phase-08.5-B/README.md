# P08.5-B PostgreSQL & Repository Layer

**状态：最终实现完成，待产品验收。** 本目录记录 P08.5-B 的真实实现、验证结果及限制。所有数据写入仅针对隔离的本地开发/测试 PostgreSQL；未连接或迁移现有 IndexedDB。

| 文档 | 内容 |
|---|---|
| [EXECUTION-STATE.md](./EXECUTION-STATE.md) | 基线、执行范围、总体状态 |
| [database-schema-report.md](./database-schema-report.md) | Schema 表、字段语义与索引 |
| [repository-implementation-report.md](./repository-implementation-report.md) | Repository 能力及覆盖边界 |
| [transaction-consistency-report.md](./transaction-consistency-report.md) | 事务、幂等、并发和恢复边界 |
| [migration-readiness-report.md](./migration-readiness-report.md) | IndexedDB 映射与未来迁移准备 |
| [integration-test-report.md](./integration-test-report.md) | PostgreSQL 与工程验证 |
| [browser-test-results.md](./browser-test-results.md) | Local Mode 与浏览器回归 |
| [final-browser-regression-report.md](./final-browser-regression-report.md) | P08.5-A API、Agent 与浏览器套件最终复测 |
| [local-mode-regression-report.md](./local-mode-regression-report.md) | Local Mode、IndexedDB 刷新/重启与核心领域回归 |
| [browser-evidence/](./browser-evidence/) | 隔离 Chrome 截图和网络日志 |
| [unresolved-issues.md](./unresolved-issues.md) | 限制、风险及后续决策 |
| [ADR-001-repository-port-gap.md](./ADR-001-repository-port-gap.md) | 现有 IndexedDB Repository 缺少共用端口时的兼容决策 |
| [dependency-audit-report.md](./dependency-audit-report.md) | npm 10 项 moderate findings 的依赖路径与风险判断 |

## 本地数据库

首次运行 `npm run db:setup` 生成权限为 `0600` 的 `.env.postgres`，随后运行 `npm run db:up`、`npm run db:migrate`。真实集成测试使用独立数据库：`npm run db:test:up` 后运行 `npm run test:postgres`。`npm run db:down` 和 `npm run db:test:down` 只停止容器，不删除命名卷。禁止使用 `docker compose down -v`。

Local Mode 仍使用 IndexedDB；Server Persistence 的 repository 模块只供服务端调用，尚未接入 Service Graph 或前端 API。

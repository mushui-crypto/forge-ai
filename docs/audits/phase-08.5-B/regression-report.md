# Local Mode 与工程回归报告

## Local Mode

- 本轮只更新 Asset、Canvas Agent 浏览器测试定位器，新增 focused Export 浏览器测试，以及审计文档和截图；未改业务代码、IndexedDB、Local Service Graph、Facade 或 PostgreSQL 迁移。
- Asset Lifecycle、Export UI、Canvas Agent 三项 Final Regression Closure 专项均通过：D1 A–L、原文件/ZIP+manifest 实际下载及来源恢复、Canvas TaskRun 来源对象/刷新/项目隔离。
- 旧 H1 Schema Upgrade fixture 在进入 Export UI 前返回 `STORAGE_UNAVAILABLE`；P045-B04 返回 `REVISION_CONFLICT`。两项均为 P08.5-A clean-main 已记录基线，不归因本轮。
- 本轮未重跑 `npm test`、typecheck、lint、build 或 PostgreSQL 测试，因为只修改测试脚本和文档。Final Closure 已有工程测试结果保持有效；相关浏览器脚本及 `git diff --check` 已执行并通过。

## 工程检查

| 命令 | Final Closure 已有结果 |
|---|---|
| `npm run test:postgres` | 通过：故障注入 + 真实 PostgreSQL Schema/Repository 测试 |
| `npm test` / `npm run test` | 三轮均通过，每轮 184/184 |
| `npm run typecheck` | 通过 |
| `npm run lint` | 通过 |
| `npm run build` | 通过 |

PG 测试使用仓库已有隔离容器，验证后停止；本轮未连接或清理任何数据库。

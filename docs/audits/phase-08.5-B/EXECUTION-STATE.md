# 执行状态

## 当前基线

- **当前 GitHub main：** `2d5a337f012e336a0315b159d7f43be9bdd52d85`；P08 已在其提交历史中。
- **P08.5-A：** 已包含在工作区的未提交修改中。P08.5-B 在此基础上增量实施，未清理、覆盖或重置这些修改。
- **目标：** Node.js + TypeScript 模块化单体中的 PostgreSQL 持久化和 Repository 基础。

## 能力状态

| 能力 | 状态 | 分类 |
|---|---|---|
| Local IndexedDB / Mock Runtime | 保留原有实现，未切换 | 当前已有能力 |
| PostgreSQL 开发/测试服务 | 专用 Compose 服务、隔离端口/卷、私有凭据脚本 | 新增能力 |
| 正式 Schema | `001_initial.sql` + additive `002`/`003` 补齐历史版本、操作、归档及 Export 时间字段 | 新增能力 |
| 迁移器 | 文件排序、事务、advisory lock、SHA-256 校验、重跑无副作用 | 新增能力 |
| PG Repository | Project、Context、Canvas、Asset/Version、Task/TaskRun、Invocation、Material metadata、Journal/Receipt 基础方法 | 新增能力 |
| Workflow / Execution / NodeRun Repository | Definition 历史、Execution/NodeRun revision、操作记录和归档 | 新增能力 |
| Review Repository | Review revision、Decision/Operation 幂等、归档与历史引用 | 新增能力 |
| Export Repository | 状态 revision 历史、不可变来源快照和归档 | 新增能力 |
| Service Graph / 前端切换 | 无切换 | 明确暂缓 |
| 正式数据迁移 | 未执行 | 明确暂缓 |

## 变更范围

新增 `server/src/persistence/`、`docker-compose.postgres.yml`、数据库脚本、PG 集成测试与本目录文档。新增依赖为 `pg` 和 `@types/pg`。数据库连接不由 P08.5-A HTTP Server 自动建立；没有 PostgreSQL 时原 Server 和前端启动路径不变。

## 验收结论

截至 2026-11-10 的 Final Closure：已修复 Workflow Definition/Execution、Review 决策事务、Export 来源快照验证及数据库连接池错误映射。001–003 SQL 未修改，未新增 Schema migration；没有切换 Service Graph、开放云端业务写入或迁移 IndexedDB。

**实施验收：通过，等待产品负责人验收。** 真实 PostgreSQL 测试覆盖正负路径、跨项目资源、并发冲突、事务 rollback、删除后历史快照和故障注入；`npm run test:postgres` 通过。`npm test` 重复 3 次，每次 184/184；typecheck、lint、build 通过。测试专用 PostgreSQL 容器在测试后停止。分项证据见 Workflow、Review、Export、错误处理、集成测试及回归报告。

2026-11-10 首轮 Final Browser Regression 曾因 D1/Canvas 旧定位器失败；本轮按当前 UI 更新脚本后，D1 Asset Lifecycle 与 Canvas Agent 专项通过。Export UI 由独立 fresh-profile 浏览器测试覆盖，原文件及 ZIP+manifest 下载、刷新和来源快照通过。H1 旧 Schema Upgrade fixture 和 P045-B04 仍保留为已知基线问题。详细见 `final-browser-regression-report.md` 与 `local-mode-regression-report.md`。

**浏览器验收结论：** 本轮目标场景 3/3 通过；没有发现由 P08.5-B PostgreSQL Repository 引起的 Local Mode 回归。Live TokenBox/ModelInvocation UI 未发起付费请求，未验收。P08.5-C/D/E、P09 未启动。

## Final Regression Closure（2026-11-10）

- Asset Lifecycle（D1）通过：对齐当前资产 UI 定位器后，独立 Chrome A–L 流程验证版本、软删除/垃圾箱恢复、永久删除、历史追溯、刷新和删除失败后的恢复。
- Export UI 专项通过：首次加载、测试项目资产、原素材与 ZIP+manifest 下载、manifest 来源和刷新后的历史快照均通过。
- Canvas Agent 通过：当前控件定位、Mock TaskRun、Task/Run 来源对象一致、刷新恢复及项目隔离通过。
- 本轮仅修改浏览器测试脚本与审计文档；没有修改业务代码、冻结契约或数据库迁移。对应 Chrome 脚本复跑及 `git diff --check` 通过。
- 旧 H1 Schema Upgrade fixture 仍在进入 Export UI 前返回 `STORAGE_UNAVAILABLE`，P08.5-A clean-main 已记录；P045-B04 的基线失败继续单独跟踪。

**本轮要求的三个专项场景：3/3 通过。** P08.5-C/D/E、P09 未启动，等待产品验收。

**状态边界：** P08.5-B Repository 实施和本轮最终修复已完成。Service Graph 未切换、IndexedDB 未迁移、API 未连接这些 PG Repository。P08.5-C 仅完成前置架构设计，未开始认证实现；不启动 P08.5-C/D/E 或 P09。

# D03-E03 验证记录

基线 `e564ec82674de80c83f2d9a6f1541dfd67267db4`。恢复时核对了全部变更及未跟踪文件。依赖锁和迁移文件与该基线一致。日志保存在独立工作区的上一级 `logs/`，未纳入 Git。

| 检查 | 执行命令 | 结果及日志 |
|---|---|---|
| 串行回归 | `bash ../run-general.sh` | 244 通过，0 失败，0 跳过。含 D03-A～E03、D02、Canvas/Workflow 和 Agent。 `regression.log` |
| E03 最终专项 | `bash ../run-special.sh` | 1 通过，含多项 HTTP 与数据库断言。 `special-release.log` |
| P09-D/D01 Fixture | `bash ../run-p09d.sh` | 11 通过，0 失败，0 跳过。 `p09d.log` |
| Chrome | `bash ../run-chrome.sh` | 历史差异、焦点、刷新回读及 390px 无横向溢出。 `chrome.log` 和 `d03-e03-chrome/` |
| TypeScript、ESLint、构建 | `npm run typecheck`、`npm run lint`、`npm run build` | 全部通过。 `final-typecheck.log`、`final-lint.log`、`final-build.log` |
| 空白和 Schema | `git diff --check`；Git 基线字节比较、迁移目录未跟踪检查及 `shasum -a 256` | 通过。 `final-diff-check.log`、`final-schema.log` |
| 025 兼容 | `bash ../run-migration-025-final.sh` | 隔离 PostgreSQL 中从已有数据的 024 升级 025，并验证旧 API。 `migration-025-final.log` |

串行和专项使用隔离 PostgreSQL 17、Fixture Adapter 和临时数据，P09-D 使用隔离容器中的图片解码 cgroup。Chrome 通过临时 PostgreSQL、Vite、真实 UI 和零费用 Adapter 走生成、历史回读与展示。所有模型响应均为 Fixture。未连接正式数据库。

专项核对两个 API 实例并发、相同请求回读、API 重启、提交前失败、提交确认丢失、模型超时、SIGKILL、缓存时限、非法 DAG、项目隔离和撤权。成功 Proposal 与收据共同提交。历史快照在草稿修改和 Workflow 归档后保持原样。Draft、Workflow Run 与 AssetVersion 未因生成而变更。分页用 22 条实际生成记录覆盖两页。恢复轮次沿用上述完整行为日志，并重跑工程检查及 025 兼容检查。

初次串行回归发现关闭 Fixture 时旧 POST 路径的 404 变成了 503。恢复该契约后完整回归通过，日志保留在 `regression-initial.log`。首轮 Chrome 的 CDP Enter 步骤未触发详情，最终脚本验证了键盘焦点与按钮打开详情，未将 Enter 激活计为通过。保留 `chrome-initial.log` 与后续复跑证据。高容量分页压测、长期数据保留以及真实 Provider 生产验证未执行。

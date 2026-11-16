# D03-E04 验证结果

| 检查 | 命令及结果 |
|---|---|
| E04 专项 | `bash ../run-special.sh`，1 个集成场景通过，无失败或跳过。 `special-release.log` |
| 串行回归 | `bash ../run-general.sh`，245 通过，无失败或跳过，覆盖 D03-A～E04、D02、Canvas／Workflow 和 Agent。 `regression.log` |
| P09-D／D01 | `bash ../run-p09d.sh`，11 通过，无失败或跳过。 `p09d.log` |
| Chrome | `bash ../run-chrome.sh`，桌面、390px、Enter、Space、焦点、采纳、拒绝、过期禁用和刷新回读通过。 `chrome-release.log`、`d03-e04-chrome/` |
| 工程 | `npm run typecheck`、`npm run lint`、`npm run build`、`git diff --check` 通过。 `final-typecheck.log`、`final-lint.log`、`final-build.log` |
| Schema | Git 比对迁移和依赖，未发现变更。025 兼容升级用例包含于串行回归。 |

原始日志在独立工作区的上一级 `logs/`。自动化使用隔离 PostgreSQL 17、网络隔离容器、Fixture Adapter；浏览器使用临时 PostgreSQL、Vite 和 Chrome。首轮专项及浏览器日志均保留。最终专项补充了同一操作者跨实例竞态、篡改依赖和审计断言。浏览器最后复测了居中确认框。并发用两个 HTTP 服务实例和不同／相同操作者模拟标签竞争，浏览器未单独运行双标签竞态。

集成验证包含同键回放、提交前回滚、提交确认丢失、新服务实例回读、采纳／拒绝竞争、草稿版本变化、权限撤销、匿名、Viewer、跨项目、CSRF、客户输入篡改、无效依赖和归档引用。采纳只更新 Draft 并递增一次版本，拒绝不改 Draft。确认既有 Workflow Run、AssetVersion 和正式 Plan Revision 数量未增加。实际模型派发计数仅来自用于准备测试的 Proposal Fixture。

未验证真实生产 Provider、正式数据库或 Workflow 的实际执行 Preflight。没有迁移、生产部署或真实模型调用。

# D03-E05 实际验证

| 验证 | 结果与原始日志 |
|---|---|
| 串行回归，`bash ../run-general.sh` | 246 通过，0 失败、0 跳过，含 D03-A～E05、Agent、D02 和 Canvas/Workflow。 `regression.log` |
| E05 专项，`bash ../run-special.sh` | 1 个多场景集成用例通过。最终补测不同键并发发布与 Workflow 归档后冻结来源。 `special-release.log` |
| P09-D／D01 Fixture，`bash ../run-p09d.sh` | 11 通过，0 失败、0 跳过。 `p09d.log` |
| Chrome，`bash ../run-chrome.sh` | 桌面、390px、显式发布、刷新来源、原建议定位与焦点通过。 `chrome.log`、`d03-e05-chrome/` |
| 工程 | TypeScript、ESLint、Production Build、Diff Check 通过。 `typecheck.log`、`lint.log`、`build.log` |
| Schema | Git 比对 025～033 及其他迁移文件，均不变。既有兼容升级用例在串行回归中通过。 |

日志在独立 Worktree 的上一级 `logs/`。自动化使用隔离 PostgreSQL 17、网络隔离容器与确定性 Fixture Adapter。浏览器使用临时 PostgreSQL、Chrome 和真实 Server Mode 页面。P09-D 图片验证使用容器内真实 cgroup v2，模型响应仍为 Fixture。未调用真实付费 Provider。

专项从计划创建、Brief 确认和基础版本开始，经过授权上下文读取、生成、E03 保存、E04 拒绝或采纳、后续人工修改／删除、显式发布和来源回读。验证未发布时只有收据，两个先后建议均可追溯，旧 Proposal 差异和旧 Revision 保持原样。旧数据形状在隔离数据库模拟。事务故障注入覆盖 COMMIT 前回滚、COMMIT 成功后确认丢失、同键恢复、不同键竞争，以及新 API 实例读取。Viewer、跨项目、撤权、CSRF、过期版本和归档引用均有自动断言。未产生额外 Workflow Run 或 AssetVersion。

未执行生产部署、正式迁移、真实 Provider 上线、高容量历史压测或完整逐字段编辑审计。初次专项原始 `special.log` 和最终专项日志均保留。

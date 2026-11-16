# D03-E02 测试结果

| 验证 | 结果 |
|---|---|
| E02 专项 | 2 通过，0 失败，0 跳过。测试包含多项拒绝路径和状态断言。 |
| E01、E02、Agent Runtime、D03-A～D、D02 和 Canvas/Workflow 串行回归 | 243 通过，0 失败，0 跳过。含 E02 专项，不重复计数。 |
| P09-D / D01 隔离 Fixture | 11 通过，0 失败，0 跳过。 |
| 工程检查 | TypeScript、ESLint、Production Build、Git Diff Check 通过。 |

使用网络隔离的容器和 PostgreSQL 17。E02 替换 TokenBox Adapter 的 fetch，使用确定性响应及故障注入。P09-D 使用隔离容器中真实 cgroup v2 图片解码子树，仍使用零费用模型响应。完整回归可从仓库根运行已有 Phase 09 用例并加入 `scripts/d03-e02-proposal.test.mjs`。E02 使用 `DATABASE_URL_TEST` 指向专用的 `127.0.0.1:54330/forge_ai_test`，测试会建立并删除自己的临时数据库。

本地原始日志位于独立 Worktree 的上一级 `logs/`。索引为 `special-release.log`、`regression.log`、`p09d-release.log`、`typecheck.log`、`lint.log` 和 `build.log`。首次专项的撤权断言使用了不属于 membership 表的状态，导致等待中的替身没有释放并超时。修正为现有 `removed` 状态并在 finally 释放测试阻塞。原始日志 `special.log` 保留。

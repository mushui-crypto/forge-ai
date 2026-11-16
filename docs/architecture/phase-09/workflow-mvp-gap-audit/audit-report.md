# Workflow MVP 缺口审查报告

> 下方 Image Promotion 的 Blocked 记录属于本次缺口审查快照。当前开发、功能联调和正式发布状态见 [Phase 09 状态](../README.md#2026-11-17image-promotion-当前状态)。

2026-11-16。GitHub `main` 为 `fb9c979a405c4b7a3df5a3fed6b4bfee5d341359`，[PR #22](https://github.com/mushui-crypto/forge-ai/pull/22) 已合并到该 SHA，[合并后 CI](https://github.com/mushui-crypto/forge-ai/actions/runs/43854503092) 成功。审查文档在独立 worktree 和 `codex/workflow-mvp-gap-audit` 分支。原混合工作区未编辑、清理或重置。

## 结论

**当前未达到 Text-only Workflow MVP。** 普通画布能启动符合条件的绑定图，但默认无真实执行器，新用户零 Project 无法进入画布，普通画布无直接可执行 Text 图创建及正式文本结果回读。项目 Workflow 的受控模板有实际 API 接线，传给 Runtime 的项目级 Run 独立于画布。手动 Text Promotion、固定版本和持久保存已实现。P0 为三项，详见[缺口清单](blocking-gaps.md)。

**Text → Image → Output** 的提示词、固定参考图、图片提交、写回及冲突恢复有 D01 隔离 Fixture 证据。正常 Server 有按配置启用的 prompt-only Image executor，但参考图和 Canvas sink 装配依赖 Fixture。图片生成真实调用未验证，**Image Promotion 继续 Blocked**。普通创作没有 Production Plan 或 Agent Proposal 前置。既有 active session、项目授权、单操作幂等、总开关、可计数派发与 unknown 不重派继续适用。

## 本轮实际执行

- 阅读架构、Phase 09 验收矩阵和 D03-GATE-01，沿普通画布和项目模板追踪实际事件、REST 路由、固定版本、Worker、Provider、Output 与 Promotion。使用 impeccable product 基线从源码检查可达控件、状态提示、键盘和窄屏风险。浏览器可操作性仍待实测。
- 在当前 SHA 用 Node 24.18.0 及独立 PostgreSQL 16（私有临时数据目录和独立账号，只监听 IPv6 回环）运行定向用例。子进程使用白名单环境，数据库为合成 Fixture，模型用注入替身。结果 **59 通过，0 失败、0 跳过、0 取消**，真实付费派发 **0**。覆盖固定绑定、端口连线、Run 命令恢复、Canvas Output 对象、Worker 中断、D2 Text 提交/保存、D3 项目模板和 Image executor 替身。
- `npm run typecheck`、`npm run lint`、`npm run build` 均退出 0。新 worktree 的在线 npm 安装停在依赖拉取，离线缓存有缺项。使用同一 lockfile（SHA-1 `c8cf48e93eec3f40438ae2ce5d64c24587fc48f3`）对应的本机依赖副本完成检查。原工作区依赖仅读取。第一次未配置隔离 PG 的预跑有一项环境失败，最终以上述隔离执行结果为准。
- 机器日志在本机 `/tmp/forge-workflow-mvp-gap-audit/`，含 `source-sha`、`fixture-isolated.log`、`pg-bootstrap.log`、`postgres.log`、`checks.log`、`dependencies.log`。PostgreSQL 测试进程已停止。

使用独立 Fixture 连接与清洁环境运行的测试选择如下。夹具约束数据库 URL 为 `localhost:54330/forge_ai_test`，复现须先确保专用隔离实例。

```sh
env -i PATH="$PATH" NODE_ENV=test DATABASE_URL_TEST="$AUDIT_DATABASE_URL" \
  NODE_OPTIONS=--dns-result-order=ipv6first \
  node --experimental-strip-types --test --test-concurrency=1 \
  scripts/p09-c01-binding.test.mjs scripts/p09-c02-02-connections.test.mjs \
  scripts/p09-c02-03-controller.test.mjs scripts/workflow-image-executor.test.mjs \
  scripts/canvas-output-node.test.mjs scripts/p09-c02-03-server.test.mjs \
  scripts/p09-d2-text.test.mjs scripts/p09-d3-normal-server.test.mjs
```

## 未执行及审批

浏览器桌面、390px 和键盘、C03/Promotion 专项、P09-D/D01 完整 Linux/RustFS、B05-R2/R3 故障专项均未复跑。历史依据和未入库日志见[验证索引](capability-matrix.md#验证索引)。本轮未使用生产数据、启用真实 Provider、执行真实付费模型调用或改动业务代码、迁移与配置。真实单次 Text、实际图片模型调用、Image Promotion 启用、生产数据库和部署分别需要授权。W01～W03 保持 Proposed。

建议提交的下一个最小开发 PR 仅做已有可写项目中的画布 Text 纵切，同一 Run 展示正文并刷新回读，先以隔离 Fixture 验收。另补零项目账号入口，再完成完整使用路径验收。详见[实施提案](implementation-plan.md)。

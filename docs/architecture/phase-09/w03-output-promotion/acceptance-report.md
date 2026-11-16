# W03 验收记录

基线为已合并 W02 的 main `6184d9206ec207dba14a404c6ee6b6cee69be90b`。验收使用独立 Worktree、一次性 loopback PostgreSQL、正常 HTTP Server / Worker 和注入的合成 Text Provider。W02 另用本地隔离 RustFS。真实付费模型调用 **0 次**。

## 用户路径

登录 → 开始创作 → 创建并绑定 Text Workflow → 在画布检查执行条件并明确确认启动 → 再运行一次 → 选择较早 Run → 保存为资产 → 确认名称 → 查看资产 → 刷新 → 打开固定版本的关联 Material → 返回画布确认历史结果仍在。

测试以不同文本创建 Run A 和 Run B，并用输出 slot、Run / NodeRun、数据库来源引用和 Material UTF-8 摘要交叉核对。浏览器另断言刷新后资产详情所显示的材料逐字等于 Run A 的文本。

## 权限、幂等与恢复

- 专项 HTTP 测试验证未登录拒绝、跨用户保存与固定版本读取拒绝、错配 Run / Output、Output 不存在、空名称，以及损坏的内联正文。正文缺失时读取和保存均返回 422，资产数保持不变。
- 同键并发保存返回相同 Asset / AssetVersion。浏览器注入一次已提交但回执丢失的请求，确认双击只发一个请求，人工重试复用原键，服务端只有一个资产。
- PostgreSQL 拒绝更新不可变 AssetVersion。关闭并重建同一监听端口的 API Server 后，固定版本及源正文可以读取，同键重放返回原提交结果。
- 原 Promotion 回归覆盖写入故障的事务回滚与重启后读取。Image Promotion 继续为 **Blocked**。

## 本轮结果

| 检查 | 结果 | 本机证据 |
| --- | --- | --- |
| W03 专项 | 3/3，通过。包含正常 HTTP、Chrome 1440px 与 390px。 | `w03-keyboard.log`，`1440-dialog.png` / `390-dialog.png`，`1440-asset-version.png` / `390-asset-version.png` |
| W01 专项 | 5/5，通过。包含桌面与 390px 的画布执行、未知结果恢复和历史回读。 | `w01-keyboard.log`，`w01-screens/` |
| W02 专项 | 4/4，通过。包含无项目起步、按需草稿、刷新与桌面 / 390px。 | `w02.log` |
| 定向回归 | 115/115，通过。覆盖 Runtime、Output、Promotion、AssetVersion、权限、幂等与 Image Stub。 | `regression.log` |
| Typecheck、Lint、Build | 均通过。 | `/tmp/forge-w03-typecheck.log`、`/tmp/forge-w03-lint.log`、`/tmp/forge-w03-build.log` |

浏览器复跑中，画布执行预检改由聚焦按钮并按 Enter 验证，避开窄屏滚动后坐标点击的偶发丢失。确认启动、保存表单和资产导航继续走原 UI。

## 复跑命令

```sh
npm run typecheck
npm run lint
npm run build

node --experimental-strip-types --test --test-reporter=tap scripts/w03-output-promotion.test.mjs
node --experimental-strip-types --test --test-reporter=tap scripts/w01-canvas-text.test.mjs
node --experimental-strip-types --test --test-reporter=tap scripts/w02-direct-canvas.test.mjs

node --experimental-strip-types --test --test-concurrency=1 \
  scripts/p09-c01-binding.test.mjs scripts/p09-c02-02-connections.test.mjs scripts/p09-c02-03-controller.test.mjs \
  scripts/workflow-image-executor.test.mjs scripts/canvas-output-node.test.mjs \
  scripts/p09-c02-03-server.test.mjs scripts/p09-d2-text.test.mjs scripts/p09-d3-normal-server.test.mjs \
  scripts/p085-c1-identity.test.mjs scripts/p085-c2-membership.test.mjs scripts/p085-c3-authorization.test.mjs scripts/p085-c4-business.test.mjs \
  scripts/p09-b03-execution-api.test.mjs scripts/p09-c02-04a-promotion.test.mjs scripts/p09-c03-text.test.mjs
```

专项运行分别设置 `FORGE_W01/W02/W03_FIXTURE_DATABASE` 和 `FORGE_W01/W02/W03_BROWSER=true`，环境为 `NODE_ENV=test`。定向回归使用专用 `DATABASE_URL_TEST`。本机日志及合成数据截图存于 `/tmp/forge-w03-acceptance/`，未纳入版本库。后续能力和未验证异常见[已知限制](known-limitations.md)。

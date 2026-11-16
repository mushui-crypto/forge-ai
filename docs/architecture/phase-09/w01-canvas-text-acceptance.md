# W01 普通画布 Text Workflow 验收

基线为 GitHub main `8301a0983d3db32bc3b7d0966b16d674168339b9`（PR #23）。范围为已有可写 Project 的普通 Server Canvas，等待独立产品验收。

## 使用路径

1. 打开项目画布的 **Workflow** 面板，展开 **新建文本 Workflow**。填写提示词，点击 **创建并绑定**。入口沿用已有项目 Text 能力和服务端配置模型，提示词最多 512 UTF-8 字节。
2. 创建成功后，执行面板选中新 Workflow。点击 **检查执行条件**，再点击 **确认启动**。
3. 执行完成后，在 **文本结果** 读取该 Run 中生成节点已提交的正文。可以选择 **运行历史** 中的旧 Run。刷新页面并重新进入同一画布的执行面板可看到所选 Run 和正文。

## 实现

- [画布 Text 表单](../../../src/server-mode/CanvasTextWorkflowForm.tsx) → [Canvas Text authoring 路由](../../../server/src/api/business-router.ts) → [createCanvasTextWorkflow](../../../server/src/modules/workflow-runtime/canvas-text-authoring.ts)。复用 Text Template 生成 v2 `asset.text@1 → ai.text.generate@1`。校验活跃 Session、`canvas.write`、`workflow.write` 和 Canvas revision，事务内保存 Definition、两处固定版本绑定及幂等收据。保存动作只改 Definition 和画布。
- [CanvasExecutionPanel](../../../src/components/canvas/CanvasExecutionPanel.tsx) 复用 `CanvasExecutionController` 的预检、显式 Run、原启动命令持久化和历史选择。超时后进入 unknown 的派发按 Runtime 原规则暂停并等待核查。启动收据丢失时由用户明确用原键恢复。
- [CanvasTextOutputs](../../../src/components/canvas/CanvasTextOutputs.tsx) 根据选中 Run 的冻结 Definition 和已成功生成节点，从正式 Outputs 分页读取 slot，再通过 Output Reader 取完整正文。历史切换中止旧读取，网络故障后可单独重读正文。查看正文无需创建资产。现有 `output.canvas@1` 为图片写回节点，本范围直接消费 Text 生成节点已提交的 Output。

## 验证

| 验收 | 证据 |
| --- | --- |
| 同键并发创建、固定绑定 | 隔离 PostgreSQL 的两个并发请求得到同一 Definition 及画布 revision。空权限、过期 revision、超出 UTF-8 限制、同键异内容均被拒绝。创建时替身调用数为 0。 |
| 显式运行和网络故障 | Chrome 连续点击只发出一个启动 POST。模拟 API 提交后响应丢失，刷新只恢复原意图。用户点击恢复后原键重放，得到同一 Run，替身只有一次派发。独立注入正文读取失败，重新读取只发 GET。 |
| 正式结果 | 桌面核对 Run、生成 NodeRun、Output slot、API 正文和 UI 正文，保留多行 UTF-8。Viewer 读正式正文返回 404。第二次显式运行后可回选第一条，刷新后读同一正文。 |
| 390px | 创建和绑定、键盘 Enter 启动、正文显示及刷新回读通过，无页面横向溢出。 |
| 撤权与结果未知 | Editor 预检后被撤权，启动请求返回 404，零派发。派发后超时的 Run 暂停，生成 Attempt 为 `outcome_unknown`，没有生成 slot，原键重放和继续轮询均不增调用。 |
| 结果统计 | W01 专项 **5 通过 / 0 失败 / 0 跳过**（含父测试）。定向回归 **59 通过 / 0 失败 / 0 跳过**。Typecheck、Lint、Build、diff 检查通过。真实付费调用 **0**。 |

[专项脚本](../../../scripts/w01-canvas-text.test.mjs) 使用正常 Server HTTP、Workflow Worker、隔离 PostgreSQL 和可计数 Text 替身。Chrome 访问同一隔离 Server。先执行 `npm run build`，再传入仅用于本次验收的新建空数据库 URL（名称须匹配 `forge_w01_fixture_<16 位十六进制>`，主机为 `127.0.0.1`）。日志和截图均留在本机 `/tmp/forge-w01-acceptance/`，对应 `w01-final.log`、`regression.log`、`desktop-history.png`、`390px-result.png`。

```sh
env -i PATH="$PATH" NODE_ENV=test FORGE_W01_FIXTURE_DATABASE="$AUDIT_DATABASE_URL" \
  FORGE_W01_BROWSER=true FORGE_W01_EVIDENCE_DIR="$AUDIT_EVIDENCE_DIR" \
  node --experimental-strip-types --test --test-reporter=tap scripts/w01-canvas-text.test.mjs
```

定向回归在另一个 PostgreSQL 实例以 `NODE_ENV=test`、隔离 `DATABASE_URL_TEST` 和 `node --experimental-strip-types --test --test-concurrency=1` 串行执行：`p09-c01-binding`、`p09-c02-02-connections`、`p09-c02-03-controller`、`workflow-image-executor`、`canvas-output-node`、`p09-c02-03-server`、`p09-d2-text`、`p09-d3-normal-server`（均为 `scripts/*.test.mjs`）。

Image Promotion 仍为 **Blocked**。零项目入口和真实 Provider 验收另行开展。

# PP-04 验收记录

在独立分支 `codex/pp-04` 实施。第一批提交为 `91684b2`，第二批提交为 `040ffc4`。本轮使用本机 Chrome、临时 PostgreSQL 数据库和进程内模拟 Provider。截图与执行记录均来自测试项目。

## 阶段交互与布局

原实现使用持久化字段直接控制展开状态。点击后依次执行 PATCH、重新读取整个画布、更新 React 状态。共享 busy 标志会让其他阶段的重命名与添加任务按钮退出组件树。阶段与任务的 key 均为稳定 ID。

新版先更新当前阶段，后台依次保存布局操作，并使用服务端返回的草稿版本更新缓存。轮询丢弃较旧版本。一次外部更新与本地保存冲突时，当前阶段会显示错误并重新读取。保留了移动阶段和草稿版本检查。

新规划将阶段放在总览右侧，每行最多三张任务卡片。折叠保持其他阶段的画布坐标。旧规划只在用户主动选择「重新排列」时更新布局。重新排列的集成测试核对了任务、依赖和已确认成果的引用。

## 拆解入口

按钮复用品牌渐变，正文操作栏下方留白 12 px。Chrome 断言覆盖 36 px 高度、8 px 圆角、14 px 字号、12 px 内边距、渐变、加载、失败重试及已有规划状态。来源消息关联现有规划，重复提交已有来源由服务端拒绝。完整策划、普通回复、澄清和中断回复沿用原有识别条件。

## 单任务生产

任务卡片及明确的自然语言引用进入 Director。提交时校验项目权限、任务所属画布、正式修订、依赖以及已有执行，并冻结任务、阶段、策划、已确认上游成果及关联版本。文本和媒体使用现有 Agent Runner、工具注册表和 Invocation。已绑定 Workflow 继续使用原有任务执行入口。

模拟 Provider 在正式规划 v1 下交付《战士侧视规格》。重复提交同一请求返回同一 Run，另一个并发请求被拒绝。测试通过 API 和浏览器读取持久化正文，并通过确认操作将成果关联回原任务。后续依赖任务收到已确认正文，只返回“已处理。”，实际成果数为零，任务显示“制作失败”。执行历史、原修订和固定资产版本在后续变更后仍可回读。

[隔离项目执行记录](execution.json) · [画布](canvas.png) · [拆解入口](decompose.png) · [窄屏任务详情](task-390.png) · [历史成果正文](task-result.png)

## 本机测量与测试结果

Chrome 中从触发点击开始，按动画帧检查当前阶段的任务 DOM，并比较另一阶段的编辑图标节点身份。基线提交 `1aced01` 的一次采样为 62.1 ms，其他阶段的图标节点被替换。同机新版多轮采样为 1.5 至 8.2 ms，最终验收为 1.9 ms，其他阶段的原图标节点保留。该结果是点击到 DOM 更新的本机观察值，未测量屏幕呈现时间或线上 P95。

| 检查 | 结果 |
| --- | --- |
| TypeScript 与 Vite 生产构建、ESLint | 通过 |
| PP-04 和 PP-02 集成用例 | 4 项通过，含真实 PostgreSQL 与 Chrome |
| Director、Production Plan、Workflow 相关回归 | 45 项通过，0 项跳过 |
| Director 浏览器验收 | 通过，含按钮尺寸、重复点击、失败及成功回执 |
| 折叠写入冲突 | 服务端返回 409，当前阶段提示失败并恢复已保存状态 |
| 连续四次切换 | 观察到四次版本递增，刷新后与最后一次操作一致 |

上述数字为本轮选定的回归范围。全仓测试未在本轮执行。

## 复现

使用项目本地测试数据库配置。构建后的画布验收运行真实 API、Worker、Chrome 和 PostgreSQL。Director 按钮状态的浏览器验收使用可控的 API 回执。

```sh
npm run build
npm run lint
FORGE_PP02_BROWSER=true FORGE_PP02_EVIDENCE_DIR=/tmp/pp04-board node --test scripts/pp02-production-board.test.mjs
FORGE_DIRECTOR_EVIDENCE_DIR=/tmp/pp04-director node scripts/director-live-browser.mjs
node --test --test-concurrency=2 scripts/d03-a-production-plans.test.mjs scripts/d03-b-task-execution.test.mjs scripts/d03-c-batches.test.mjs scripts/d03-d-results.test.mjs scripts/director-intent-fixtures.test.mjs scripts/director-live-stream.test.mjs
```

## 已知边界

- 自然语言任务定位支持明确选中的任务、唯一任务名称，以及与交付物或任务名称相符的生成请求。歧义任务需要通过卡片指定。
- 图片与 Skill 依赖环境已注册的模型、存储和资产 Worker。本轮单任务端到端验收使用文本 Artifact。真实模型验收范围可限定为一个固定参考版本、一张图片和一次确认，等待另行授权。
- 已绑定 Workflow 的执行仍受现有运行环境开关控制。动态创建 Workflow、骨骼装配和游戏运行时测试沿用现有能力边界。
- 大任务历史的画布投影仍随执行记录数量增长。本轮覆盖功能回归和折叠交互，尚无大规模执行历史的负载数据。

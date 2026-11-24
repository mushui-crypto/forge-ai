# Game Director 实时对话 V1

画布对话继续每 1.5 秒读取一次现有的会话详情。读取会话不会派发任务。Worker、Job、Run、Invocation、任务控制和 Trace Viewer 继续使用各自原有的入口。

## 会话详情与执行过程

会话详情新增可选的 `progress.version = 1`。每个 `runs` 条目包含 `runId`、按时间和稳定 ID 排序的 `events`、可选的回复预览及更新时间。事件来自 Job、Invocation 和明确关联的 Workflow 执行。项目上下文读取、开始和结束知识检索在实际 Worker 调用边界记录。工具和 Skill 由 Invocation 的状态及时间反映进度。当前 Director 的 `workflow.query` 是读取操作。只有现有 Run 已关联 Workflow Execution 时，才显示该 Workflow 的执行事件。

执行进度使用公开投影。事件不返回工具参数、项目上下文正文、检索结果正文、模型输入或原始响应。确认仍由已有提案、权限和处理结果决定。用户可操作的暂停、继续及取消沿用原接口。模型请求中途取消后，如果既有 Worker 无法核对上游结果，会显示「结果待核对」并保留已收到的可公开内容。

## 回复分支

| 路径 | 输出 |
| --- | --- |
| `director.plan` 的直接回答和澄清 | 顶层字段以 `mode` 和 `message` 开头，且模式明确为 `reply` 或 `clarify` 时，逐批显示已解码的文本。字段顺序不同则显示校验后的完整回复。 |
| `director.plan` 的工具计划、上下文提案和显式画布输出 | 显示执行进度。提案校验完成后继续使用原确认组件。 |
| `director.reply` | 从现有调用的顶层 `message` 提取文本。该调用仍由原来的工具执行路径触发。 |
| Provider 公开思考摘要 | 当前保持关闭。已核对本地配置为 `https://tokenbox.you` 的 `gpt-6.1-sol`，代码通过 Chat Completions SSE 读取 `delta.content`。分片、Unicode、JSON 转义和使用量尾帧的传输行为可使用夹具验证。实际网关、当前模型的结构化字段顺序及公开摘要尚未通过付费请求验证。 |

预览按 Run 持久化，最长与现有回复上限一致。正式回复完整校验后，在同一数据库事务写入消息、关联消息 ID 并清除预览。界面继续用同一个用户消息和 Run 对应的 Agent 区块渲染。失败或取消时预览仍可读取，并标为未完成。

## 数据库兼容与回滚

部署新服务前通过现有迁移器应用 `039_director_reply_previews.sql`。迁移为已有回复去重表添加可空消息 ID，并增加只存当前回复预览的表。旧消息和去重记录无需回填。旧版应用能读取经过迁移的数据库，应用回滚时可保留 039 的结构及现有正式消息。迁移器会校验已应用的历史迁移。隔离测试库用于验证本次 schema，不在生产库执行迁移。

## 复现

- `node --experimental-strip-types --test scripts/director-live-stream.test.mjs` 使用隔离 PostgreSQL、真实 HTTP/Worker 和模拟 TokenBox SSE。
- `FORGE_DIRECTOR_EVIDENCE_DIR=/tmp/forge-director-v1 node scripts/director-live-browser.mjs` 使用本地浏览器与模拟 HTTP 接口，并输出截图。

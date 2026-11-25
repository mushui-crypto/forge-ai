# Game Director 实时对话 V1

画布对话继续每 1.5 秒读取一次现有的会话详情。读取会话不会派发任务。Worker、Job、Run、Invocation、任务控制和 Trace Viewer 继续使用各自原有的入口。

## 会话详情与执行过程

会话详情新增可选的 `progress.version = 1`。每个 `runs` 条目包含 `runId`、按时间和稳定 ID 排序的 `events`、可选的回复预览及更新时间。事件来自 Job、Invocation 和明确关联的 Workflow 执行。项目上下文读取、开始和结束知识检索在实际 Worker 调用边界记录。工具和 Skill 由 Invocation 的状态及时间反映进度。正在执行的规划 Invocation 显示「正在分析任务」。当前 Director 的 `workflow.query` 是读取操作。只有现有 Run 已关联 Workflow Execution 时，才显示该 Workflow 的执行事件。

执行进度使用公开投影。事件不返回工具参数、项目上下文正文、检索结果正文、模型输入或原始响应。确认仍由已有提案、权限和处理结果决定。用户可操作的暂停、继续及取消沿用原接口。模型请求中途取消后，如果既有 Worker 无法核对上游结果，会显示「结果待核对」并保留已收到的可公开内容。

## 回复分支

| 路径 | 输出 |
| --- | --- |
| `director.plan` 的直接回答和澄清 | Provider Schema 和输出指令都把 `answerMode`、`answerText` 放在前面。增量解析器只在该顺序下明确识别出 `reply` 或 `clarify` 后发布文本。其他顺序走完整校验。服务端把传输字段映射回内部的 `mode`、`message`。 |
| `director.plan` 的工具计划、上下文提案和显式画布输出 | 显示执行进度。提案校验完成后继续使用原确认组件。 |
| `director.reply` | 从现有调用的顶层 `message` 提取文本。该调用仍由原来的工具执行路径触发。 |
| Provider 公开思考摘要 | 当前保持关闭。已核对本地配置为 `https://tokenbox.you` 的 `gpt-6.1-sol`，代码通过 Chat Completions SSE 读取 `delta.content`。分片、Unicode、JSON 转义和用量尾帧由 SSE 夹具覆盖。真实网关验收以 PR #62 对应的复验记录为准。 |

预览按 Run 持久化，最长与现有回复上限一致。正式回复完整校验后，在同一数据库事务写入消息、关联消息 ID 并清除预览。界面继续用同一个用户消息和 Run 对应的 Agent 区块渲染。会话详情读取在同一数据库快照内判定正式回复标记和预览。旧 Worker 写入正式回复后，该标记也会抑制预览。失败、取消或结果待核对且没有正式回复时，已收到的公开文本仍可读取，并标为未完成。

## 数据库兼容与回滚

部署新服务前通过现有迁移器应用 `039_director_reply_previews.sql`。迁移为已有回复去重表添加可空消息 ID，并增加只存当前回复预览的表。旧消息和去重记录无需回填。旧版应用能读取经过迁移的数据库，应用回滚时可保留 039 的结构及现有正式消息。迁移器会校验已应用的历史迁移。隔离测试库用于验证本次 schema。

发布依次暂停新派发、排空在途任务、备份数据库、应用 039、同步切换 API 与 Worker，然后验证旧会话、运行状态、回复和去重。回滚时暂停派发并停止或排空新版 Worker，同步切回旧 API 与 Worker，保留 039 和已经提交的消息。若上游结果处于待核对状态，先确认调用结局再决定是否手动重试。

## 复现

- `node --experimental-strip-types --test scripts/director-live-stream.test.mjs` 使用隔离 PostgreSQL、真实 HTTP/Worker 和模拟 TokenBox SSE。
- `FORGE_DIRECTOR_EVIDENCE_DIR=/tmp/forge-director-v1 node scripts/director-live-browser.mjs` 使用本地浏览器与模拟 HTTP 接口，并输出截图。

## 画布会话管理

同一个项目画布可关联多个会话。空白会话在首条消息发送成功后持久化并生成简短标题。新对话继续使用当前项目与画布，历史与 Run 的关联以会话 ID 为准。项目级历史保留已有关联画布的跳转。

会话管理 API 使用项目权限。迁移 `040_director_conversation_deletion.sql` 新增可空的删除时间，现有会话无需回填。删除会话会从历史和读取入口隐藏该会话，已有 Run、消息和画布成果继续保留。先应用 040 再启用会话管理。若回退到不识别 040 的应用版本，已删除会话可能重新出现在旧版历史中，删除标记会保留到重新升级。

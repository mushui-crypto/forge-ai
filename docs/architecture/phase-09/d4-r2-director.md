# P09 D4-R2 Game Director 交付记录

## 决策与迁移

D4-R2 批准正式 Conversation、Message 和直接执行。迁移 `022_director_conversations.sql` 增量添加四张表。验证环境为隔离 PostgreSQL，连续运行迁移两次可重放校验。部署时由现有迁移命令应用，旧表和旧记录无需回填。

| 表 | 契约 |
| --- | --- |
| `agent_conversations` | Project 必填。记录创建者、来源 Canvas、标题和消息活动时间。Canvas 引用创建时校验项目归属。 |
| `agent_messages` | 以 Project 和 Conversation 复合外键保存 User Prompt、Assistant 回复及澄清问题。执行反馈来自正式 TaskRun 和 Invocation。 |
| `agent_conversation_runs` | 每条 User Message 对应一个 TaskRun，每个 TaskRun 最多归属一个 Conversation。任务和 Run 复用既有存储。既有 Run 保持原关系。 |
| `agent_conversation_replies` | 每个 Run 最多发布一条 Assistant 消息。回复标记和消息在同一事务中提交。 |

新入口通过 `executionAuthorization.kind=director_message` 记录发送授权，既有 TaskRun 快照保留计划字段以兼容读取。内部计划保存在既有 RunDetail。历史计划确认保留在任务恢复操作及兼容 API 中。Conversation 关系按既有项目生命周期处理，项目硬删除依然受历史审计、外键和对象保护约束。

## API 和交互

- `GET /api/v1/projects/:projectId/conversations` 使用游标列出项目对话。详情返回消息、关联 Run、步骤、控制状态和模型 Invocation 用量。
- `POST /api/v1/projects/:projectId/conversations` 和 `POST .../:conversationId/messages` 通过 actor、Project、幂等键和输入摘要重放。首条消息、普通 Task、TaskRun、队列及 CommandReceipt 同事务提交，入队失败可用原键重试。
- 全局 Game Director 按项目分组与搜索。点击历史进入所属 Canvas。画布右栏使用同一 API，提交后约 1.5 秒轮询已提交状态。回复按完成的消息显示，流式增量仅在服务端消费。
- 浏览器会话保存待确认请求和已确认目标。在请求超时或刷新后可重试同一提交。项目变更后按当前可访问项目过滤。任务暂停、取消和安全恢复沿用 Run control API。
- 继续同一对话创建新的 TaskRun，并在同项目内带上最近消息和当前 Task 的上下文快照。澄清回合结束后用户可直接补充。每个对话同一时间接受一个执行中回合。
- Token 总计按唯一真实 Invocation 汇总。缺失值显示「暂无数据」，混合已知与缺失时标注「部分」。未实现积分或金额换算。

## 安全与恢复

- 新路径仅开放项目上下文、Canvas/资产/Workflow 查询及向指定 Canvas 新增文本。在服务端校验工具及 Canvas ID。资产生成、覆盖、删除、权限修改和发布不在工具范围内。
- Provider 调用前写入 pending Invocation。安全检查点可恢复已提交模型输出和工具结果；调用结果不明时使用既有 outcome_unknown 与恢复记录停在人工核对。Provider 响应或网络故障不会自动重派同一调用。
- C1 Session/CSRF、C3 角色、Worker fencing、Review、AssetVersion 不可变规则和 Promotion 安全门禁继续沿用。本轮未访问生产数据、未运行生产迁移或放行 P0-02。

## 清理与范围

Server Mode 移除新建旧 Task 的表单、Mock/TokenBox 选择器、对应页面状态及专用样式。新对话不出现计划确认。既有计划恢复按钮、旧 API 及其回归保留。Local Mode 的独立原型和存量数据继续沿用原路径。

项目归档仍未交付，本轮规格未定义归档的成员权限、恢复和在途任务策略。D4-03 和 D4-04 仍按原规划，新增文本工具不引入画布双向编排、生成历史或自动资产化。

## 验收记录

- 全量串行 620 项，618 通过，0 失败，2 项因本机缺少已验证的解码隔离而跳过。类型检查、Lint、生产构建通过。

- Chrome + 正常 API/Worker + PostgreSQL + 真实 TokenBox：选择项目、首页发送、自动打开 Canvas 右栏、刷新恢复、全局分组搜索、历史回跳、续发及真实工具写入。实际 `gpt-6.1-sol` 三条 Invocation 共 2,469 Token，分别为 909、1,112、448。第二轮 Canvas 只新增一个对应文本对象。
- HTTP + PostgreSQL + Worker：入队故障原子回滚、同键重试、同键并发重放、不同摘要冲突、项目隔离、Viewer 拒写、澄清续跑、缺失用量、外项目/外 Canvas 拒绝、取消、已提交结果恢复、未决调用不重放。可控 TokenBox SSE fixture 单独验证边界。
- Chrome 原有 C4、D、E1-A：项目首页和资产来源、Canvas 保存、TaskRun 历史恢复和角色控制、文本导出与权限撤销。

## 本轮文件

- 后端入口和服务：`server/src/api/{router,business-router}.ts`、`server/src/modules/agent-runtime/{director,conversation-repository,director-plan,runner,job-queue}.ts`。
- 数据库：`server/src/persistence/migrations/022_director_conversations.sql`。
- UI：`src/server-mode/{CreationHome,Director,ServerModeWorkspace}.tsx`、`src/server-mode/server-mode.css`。
- 测试：`scripts/p09-d4-r2.test.mjs`、`scripts/p09-d4-r2-live-browser.mjs`、`scripts/p085-d-browser.mjs`、`scripts/p09-b05-r1-http-e2e.test.mjs`。原 Workflow E2E 仍断言迁移总数，预期从 21 更新到 22。
- 文档：本记录、P09 实施计划和验收矩阵。

## Notion 同步建议

将 D4-R2 核心链路标为「实现与技术验证通过，待产品验收」，附真实 Chrome 和 PostgreSQL/Worker 证据。D4-01 归档继续单列。保持 D4-03 / D4-04、生产图片 Promotion 和积分规则的原状态；记录必要澄清下一轮复用同一 Conversation，与单次 TaskRun 的边界。

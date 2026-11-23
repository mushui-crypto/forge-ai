# 执行追踪 DTO

`src/agent/trace-contract.ts` 是字段合同。接口使用现有 API envelope，校验失败返回 422，缺会话返回 401。关闭开关、缺项目权限及项目外或缺失标识统一返回 404。返回的时间为 UTC ISO 8601。

| 对象 | 字段 |
| --- | --- |
| 列表 | `rows`、`nextCursor` |
| 执行摘要 | `taskId`、`runId`、`title`、`kind`、`createdAt`、`durationMs`、`runStatus`、`jobStatus`、`planStatus`、`models`、`toolCalls`、`usage`、`runtimeMode`、`billing` |
| 详情 | `projectId`、`conversationId`、`execution`、`nodes`、`truncated` |
| 节点 | `id`、`phase`、`at`，按证据附带 `completedAt`、`status`、`name`、`model`、`errorCode`、`revision`、`stepId`、`jobId`、`planTools`、`resultType`、`imageCount`、`parameters`、`resources`、`association`、`parentId`、`usage` |
| 产物 | `kind`、可选 `slot`、`href`。只有项目内可用资源获得路径。无法验证时 `href=null`。 |
| 用量 | `knownTotal`、`recorded`、`modelCalls`。分母是持久化逻辑模型调用数。分子是有可用 `totalTokens` 的调用数。 |

列表接受 `status`、精确 `id`、`from`（含）、`until`（不含）、`limit`（1–50，默认 25）、`cursor`。日期以 UTC 解析。游标以 Base64url 携带微秒精度创建时间、排序 ID 和 Task ID，按该元组降序。分页在用量聚合之前完成，单条 SQL 批量汇总。筛选变更从首页重新查询。详情最多返回 200 条 Invocation、200 条 Job event、32 个快照步骤，每次 Invocation 至多 16 个候选。单条 SQL 语句超时为三秒。

## 状态和缺失

- Run、Job、Plan 和 Invocation 的状态分开保留。状态筛选能命中其中任一项。
- `pending` 表示本地记录待处理，派发证据不足。`outcome_unknown` 表示明确存在结果不确定的记录，与 `paused` 可同时出现。取消事件只陈述本地控制，费用仍未对账。
- Run 用量按该 Run 的 Invocation 汇总。正式 Run 时间线另外展示关联的任务级规划调用及其单条用量。无 Run 的行按任务级 Invocation 汇总。逻辑图像调用的用量不能解读为逐图覆盖。
- 缺少已知用量时 `knownTotal=null`。已知零用量保留为零。费用始终为 `unreconciled`，界面显示「未接入账单」。耗时仅由 Run 已记录的开始和结束时间计算。
- `at=null` 表示持久化证据没有时间，该节点列在已知时间之后。缺少可靠步骤或父调用关联时标为 `unconfirmed`。没有回复证据时显示缺失提示。

## 字段边界

模型名仅接受受限 GPT、图像及 o 系列标识格式。运行器阶段名、工具名、决策枚举、错误码、参数字段名均经显式白名单。参数字段名与现有 Tool schema 取交集。结果只给结构类型、已知结果种类、计数和引用。标题为固定文案。用户或助手正文、系统 Prompt、隐藏推理、请求凭据、任意错误消息、参数值、对象路径、签名 URL、原始模型输出和二进制内容均不进入 DTO。Trace HTTP 日志使用固定路由模板，不记 ID、查询串或正文。

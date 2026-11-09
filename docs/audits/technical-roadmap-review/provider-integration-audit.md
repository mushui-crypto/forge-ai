# Provider / TokenBox 接入审查

## 现有调用链

本地工作区有完整的最小 TokenBox Gateway 骨架：

1. `src/ai/registry.ts` 定义 `ProviderDefinition`、`ModelDefinition` 和能力名称。当前 Provider 只有 `tokenbox`，`modelDefinition()` 固定返回 `providerId: 'tokenbox'`。
2. `src/ai/tokenbox-adapter.ts` 提供前端 `ProviderAdapter`，请求 `/api/ai/status`、`/api/ai/chat`、`/api/ai/structured`、`/api/ai/image`，不携带 Provider Key。
3. `server/tokenbox-gateway.mjs` 根据 `llm` / `image` 两套服务端 Key 和 Model ID 路由到 OpenAI 兼容的 Chat Completions / Images Generation API。
4. `server/index.mjs` 加载本地 `.env` 并服务构建文件和 `/api/ai/*`。默认监听 `127.0.0.1`。

## 能力核对

| 项目 | 代码现状 | 审查结论 |
|---|---|---|
| 统一请求 | LLM / structured / image 均含 `projectId`、`prompt`、可选 `context` / `taskId`；Gateway 统一验证长度与必填字段 | 有基本 DTO，但仍是 UI/AI 专用请求，不是 Agent / TaskRun 的统一执行命令。 |
| 统一响应 | `ModelUsage` 统一记录 provider、model、role、token、duration、mode；stream、structured、image 的内容字段不同 | 有角色用量形状，没有统一的持久化 `ModelInvocation`。 |
| 流式 | Gateway 转发 SSE `meta/delta/done/error`；前端逐块解析 | LLM 流式入口存在；未记录失败调用的终态/用量。 |
| 结构化输出 | `/api/ai/structured` 发送 `json_schema`，前端收到 `unknown` | 上游约束了 JSON 输出；服务端只做 JSON.parse 和浅层 Schema 存在检查，没有本地 Schema/业务对象校验。 |
| 超时 / 取消 | LLM 120 秒、Image 180 秒、模型目录 20 秒；请求关闭时 AbortController 取消上游 | 请求级超时/取消已实现；未与可持久化 TaskRun / Recovery 协调。 |
| 错误分类 | 返回状态码及可读字符串；前端以普通 `Error` 暴露 | 没有稳定的 Provider 错误类别、可重试判断、429 / 配额 / 安全拒绝域模型。 |
| 重试 | 没有自动重试 / backoff / 幂等请求机制 | 未实现。模型调用自动重试会导致重复费用，须先有 Invocation 和幂等策略。 |
| 能力声明 | Registry 标注 text / streaming / structured / image；tool-calling 当前标记不支持 | 只有一套静态 Provider 能力；未按具体模型目录实测动态声明。 |
| Provider 切换 | 注册表仅 TokenBox；前后端路由写死 TokenBox | 不支持供应商切换。保留轻量 Adapter 接口即可，暂不需要通用多 Provider 框架。 |
| 用量 / 成本 | Gateway 进程内保留最新 100 条成功记录，字段含 tokens 与 duration | 不是持久账本，无价格、币种费用、预算校验或按用户限额。Image token 缺失时为 null。 |

## Tool Calling 现状

`TOKENBOX_ENABLE_TOOLS` 默认关闭，Registry 的 `tool-calling` 能力也标记不支持。Gateway 在手动打开配置时会把 `tools` 转发给上游并发出 `tool_delta`，但 `tokenboxAdapter` 不消费该事件，FORGE AI 没有 Tool Dispatcher；因此打开开关不等于可执行工具。现阶段不应打开。

## 测试与真实调用证据

- `scripts/tokenbox-gateway.test.mjs` 有 10 个测试，使用本地假上游和测试 Fixture Key；覆盖密钥/模型按角色分流、结构化和流式解析、图片响应、状态及用量字段。它们不能证明供应商兼容性或真实模型输出质量。
- `docs/architecture/p07-tokenbox-integration.md` 记录历史测试使用模拟上游，真实生成未纳入测试；既有只读模型目录请求不是 LLM/Image 生成证据。
- P07 文档描述创作页有 LLM、结构化、Image 三个按钮；当前 `AgentWorkspace` 实际只有 LLM 流式和结构化摘要按钮。`generateImage()` 暂无调用方，文档对 Image UI 的描述已过期。
- 本次未发起真实 API 请求。代码、历史测试和提交记录中没有可验证的真实生成产物或用量收据。

## 结论

TokenBox 双通道“接入骨架”部分完成，不能标为 P07 真实生产已验收。进入真实生成前，需要先确认密钥已轮换，再补持久 Invocation、错误/费用记录与最小限流，并通过现有 Service Graph 接入正式 Agent / Asset 链。LLM、Image 的 Provider Key / Model ID 继续分开；不引入 MGRouter 或不必要的 Provider 抽象。


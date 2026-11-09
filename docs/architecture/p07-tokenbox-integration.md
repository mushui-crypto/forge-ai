# P07 第一阶段：TokenBox Gateway 接入

## 目标与架构

FORGE AI 保留自己的 Provider Registry、Model Registry、Capability Registry、Provider Adapter 与 AI Task Manager。TokenBox 是统一 API Gateway，具体模型仍由 FORGE AI 按用途单独配置。

```text
Creative Workspace
  └─ useAiTaskManager
       └─ TokenBox Provider Adapter
            └─ same-origin /api/ai/*
                 └─ Node server（仅服务端环境变量）
                      └─ TokenBox Gateway
                           ├─ LLM Key → /v1/chat/completions
                           └─ Image Key → /v1/images/generations
```

| 层 | 文件 | 作用 |
|---|---|---|
| Provider Registry | `src/ai/registry.ts` | 注册 TokenBox Gateway，与具体模型 ID 分离 |
| Model / Capability Registry | `src/ai/registry.ts` | 按 `llm` / `image` 角色返回对应模型能力 |
| 前端适配器 | `src/ai/tokenbox-adapter.ts` | 仅请求同源 API；浏览器不持有 API Key |
| AI Task Manager | `src/ai/useAiTaskManager.ts` | 管理流式文本、结构化输出、图片输出、取消和用量 |
| 服务端 Gateway Adapter | `server/tokenbox-gateway.mjs` | 角色路由、服务端密钥、输入验证、错误与用量记录 |
| HTTP 服务 | `server/index.mjs` | 加载本地服务端环境并提供 API |

## 凭据和模型隔离

所有配置只从 Node 服务进程读取：

- `TOKENBOX_BASE_URL`：TokenBox API 根地址，允许以 `/v1` 结尾。
- `TOKENBOX_LLM_API_KEY`、`TOKENBOX_LLM_MODEL_ID`：只用于语言模型请求。
- `TOKENBOX_IMAGE_API_KEY`、`TOKENBOX_IMAGE_MODEL_ID`：只用于图像生成请求。
- `TOKENBOX_ENABLE_TOOLS=false`：工具调用默认关闭。

2026-11-09 两个角色各自的只读 `/v1/models` 请求确认了 `gpt-6.1-sol` 与 `gpt-image-2.6`。P07 完成了两次 LLM 和一次 Image 真实生成，详见 [P07 验证报告](../audits/p07-live-provider-validation/EXECUTION-STATE.md)。模型 ID 可通过环境变量更换。真实生成产生账户用量；当前本地 `.env` 仅在服务端加载并由 Git 忽略，不要提交密钥。

`.env` 已加入忽略规则，配置文件权限为仅当前用户可读写。不要将密钥放入 `VITE_` 变量、前端代码、浏览器存储或提交到 Git。

**凭据状态：** 两把 Key 曾在聊天中提供；用户取消“先撤销/轮换才能调用”的前置条件，P07 在用户授权后完成最小真实调用。Key 值不记录于本文。建议用户完成验收后在控制台轮换。公开 TokenBox 文档示例使用 `tokenbox.me`，本项目按用户提供的 `tokenbox.you` 配置和凭据完成调用；两域名的供应商归属关系未独立核实。

## API

| 路由 | 用途 |
|---|---|
| `GET /api/ai/status` | 返回 LLM / Image 分开的配置状态、模型 ID 和能力，不返回密钥 |
| `GET /api/ai/models?role=llm\|image` | 使用对应角色的密钥读取 TokenBox 模型目录 |
| `POST /api/ai/chat` | LLM 流式文本，SSE `meta` / `delta` / `done` / `error` |
| `POST /api/ai/structured` | LLM JSON Schema 结构化输出 |
| `POST /api/ai/image` | Image 图像生成；只接受服务端选定的 Image 模型，不从浏览器接收模型或密钥 |
| `GET /api/ai/usage` | 最近 100 条进程内用量记录，含项目、任务、角色、模型、Token 和耗时 |

创作页将三个操作标为 TokenBox LLM 流式生成、TokenBox LLM 结构化摘要和 TokenBox Image 生成，并分别显示 LLM / Image 配置状态。生成结果附加当前 `projectId` 与选中 `taskId`。现有本地模拟计划仍可独立使用。

图像端点的 TokenBox 返回格式可能是 URL 或 Base64；服务端会统一转换为图片 URL（Base64 时使用 data URL），并保留模型与角色用量记录。图像生成响应如果未提供 Token 计数，则用量中的 Token 字段保持 `null`，不推算数值。

## 错误处理与工具调用

服务端限制请求体、提示长度和超时，拒绝跨源浏览器调用；上游失败时仅返回 Provider 和 HTTP 状态，不透传错误正文，避免回显凭据。LLM 和 Image 缺少各自的密钥或模型时会独立报告未配置，不会回退使用另一角色的密钥。

工具调用开关保持关闭。虽然聊天路由能转发工具调用增量，但 FORGE AI 暂不执行模型请求的工具；只有确认具体模型和账户支持后，才考虑启用。

## 验证范围

本地自动化测试用模拟上游验证 LLM / Image 密钥与模型严格分流、目录代理按角色选密钥、图像响应字段解析、任务关联、用量角色记录、错误正文抑制、超时与取消边界及无自动重试。P07 另执行了最小真实 LLM/Image 生成；结果、Gateway requestId 与 Provider usage 见审计报告。真实调用不是单元测试，均会产生 TokenBox 账户用量。

## 相关文件

`server/tokenbox-gateway.mjs`、`server/index.mjs`、`scripts/dev.mjs`、`src/ai/registry.ts`、`src/ai/tokenbox-adapter.ts`、`src/ai/useAiTaskManager.ts`、`scripts/tokenbox-gateway.test.mjs`、`.env.example`、`vite.config.ts`、`README.md`、`src/agent/AgentWorkspace.tsx`、`src/agent/agent.css`。

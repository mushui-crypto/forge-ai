# P07 LLM 真实调用报告

日期：2026-11-09  
状态：**目标模型预检成功；生成请求待确认账户额度与实际单价**

## 本轮结果

| 验证项 | 当前证据 | 结果 |
|---|---|---|
| 短文本生成 | Gateway 支持 Chat Completions 流式请求；TokenBox mock 测试验证了路由与增量解析 | 仅 Mock 通过；真实生成未执行 |
| 流式响应 | Gateway 转发 SSE delta、done、error；前端 Adapter 解析事件 | 仅 Mock 通过；真实流未执行 |
| 结构化输出 | 发送 JSON Schema、strict 模式并解析 JSON | 仅 Mock 通过；本地没有独立 Schema 校验 |
| 取消与超时 | LLM 上游超时为 120 秒；客户端断开会 Abort 上游 | 代码已具备，真实 Provider 行为未验证 |
| API 错误 | 非 2xx 会转为错误响应；Mock 测试验证错误响应不包含测试 Key | 仅 Mock 通过 |
| 自动重试 | 没有自动重试 | 未重试；手动重发仍可能重复计费 |

服务端实际提供 JSON 解析与上游 strict Schema 请求，但不会在返回成功前通用地按 Schema 对结果做二次校验。本轮单次结构化响应通过独立本地断言（字段、类型、额外字段检查）；这证明该响应符合本轮 Schema，不证明 Gateway 对任意 JSON Schema 都有通用校验能力。

## 未执行原因

- TokenBox Gateway 的 LLM 模型目录返回 HTTP 200，包含精确目标 `gpt-6.1-sol`。此为鉴权目录查询，不是生成调用。
- 首次目录查询因粘贴文本行末格式反斜杠返回 HTTP 401；去掉行末反斜杠后重试成功。错误正文未记录。
- TokenBox 公开价格配置返回 LLM `model_ratio=1`、`completion_ratio=5`，未提供可确认的美元单价；账户余额接口未登录返回 HTTP 401，额度未知。
- 用户已明确取消“先撤销或轮换旧 Key”的 P07 前置条件，并授权按未完整的价格/额度信息继续最小调用。

## 价格与额度

未取得 TokenBox 账户的实际美元单价、可用额度或限额，不能为目标账户估算费用。TokenBox 公开计费配置仅返回 ratio 字段。OpenAI 官方 GPT-6.1 Sol 页面给出的直接 API 标价为每百万输入 Token 2 美元、每百万输出 Token 10 美元；这不是 TokenBox 的收费确认，也未用于估算本次成本：[GPT-6.1 Sol 定价](https://developers.openai.com/api/docs/models/gpt-6.1-sol)。

## 真实结果

| 模式 | Gateway Invocation ID | Task ID | HTTP | 输出 | Token Usage | 耗时 |
|---|---|---|---:|---|---|---:|
| 流式短文本 | `70f77fd9-40dd-4aac-90c1-eb0e64a8fadc` | `p07-llm-short` | 200 | `P07_OK`，收到 3 个 SSE delta 和 done | 输入 56 / 输出 7 / 总计 63 | 4.307 秒 |
| 结构化 JSON | `2cdff8a2-f201-4677-94c8-d768f0e7e775` | `p07-llm-structured` | 200 | `{"label":"P07_JSON","ok":true}`；本轮 Schema 断言通过 | 输入 96 / 输出 19 / 总计 115 | 4.323 秒 |

两次均使用 Provider `tokenbox`、模型 `gpt-6.1-sol`、项目 `p07-live-validation`。这些 ID 是 Gateway `requestId`，不是供应商 Invocation ID 或持久 TaskRun ID。供应商未返回可确认费用；TokenBox LLM 价格接口只提供 ratio，本轮不估算费用。

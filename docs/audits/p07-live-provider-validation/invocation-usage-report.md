# P07 Invocation 与用量报告

日期：2026-11-09

## 现有字段

成功调用产生 Gateway requestId，可作为本地调用关联 ID；记录包括 Provider、Key role、模型、projectId、可选 taskId、模式、Provider 返回的 token 用量、耗时和时间。

现有接口没有独立持久 ModelInvocation 实体，也没有 TaskRun ID 字段。taskId 只能在调用方提供时关联。不能据此声称已建立完整 Task / TaskRun 审计链。

用量仅保存在当前 Node 进程的内存数组，保留最近 100 条成功记录。进程重启后清空；HTTP 失败、超时、取消或响应解析失败都不会形成完整的结算状态记录。

## 用量与费用

- LLM Token 字段仅读取供应商响应。字段缺失时保持 null；不会估算。
- Image 也尝试读取响应 usage；没有供应商用量时 Token 字段为 null。
- 未取得 TokenBox 账户实际单价、Image `model_price=0.14` 的币种/单位、账户余额或账单记录，因此没有计算实际费用。
- 没有供应商 Invocation ID；本地 requestId 不能冒充供应商请求编号。

## 本轮真实调用

| Gateway requestId | Provider / Model | Mode | Task ID | Input | Output | Total | Duration |
|---|---|---|---|---:|---:|---:|---:|
| `70f77fd9-40dd-4aac-90c1-eb0e64a8fadc` | tokenbox / gpt-6.1-sol | stream | `p07-llm-short` | 56 | 7 | 63 | 4.307 s |
| `2cdff8a2-f201-4677-94c8-d768f0e7e775` | tokenbox / gpt-6.1-sol | structured | `p07-llm-structured` | 96 | 19 | 115 | 4.323 s |
| `de2735b0-f4dd-4851-99cd-d6510741642e` | tokenbox / gpt-image-2.6 | image | `p07-image-single` | 36 | 8,192 | 8,228 | 35.940 s |

三次请求都使用项目 ID `p07-live-validation`。`taskId` 是调用方测试关联值；现有接口没有 TaskRun ID。以上 requestId 均由 Gateway 生成，不冒充供应商 Invocation ID。Image 字节为 PNG，1024×1024，478,219 bytes；仅在临时目录读取后删除。

本轮未得到实际费用。TokenBox LLM 价格仅返回 ratio，Image 的 fixed price 字段 `0.14` 未给币种/单位；没有按此计算费用。

账户额度查询未成功：`/api/user/self` 在无登录会话及仅带 API Key 时均返回 HTTP 401。没有据此猜测额度或费用。

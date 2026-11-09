# P07 执行状态

日期：2026-11-09  
状态：**最小真实调用已完成；等待产品验收**

## 范围与工作树

- HEAD 与 origin/main 同为 df72c12。
- 工作区保留了本任务开始前的 3 个未提交 UI / Canvas 改动：src/App.tsx、src/app/providers/useCanvasController.ts、src/components/canvas/CanvasWorkspace.tsx。本轮没有改动这些文件。
- 本轮修改仅限 Gateway 错误正文脱敏及其 P07 Mock 覆盖，并新增六份 P07 审计报告；未修改领域契约、Mock Runtime 或 D1–I1 流程。
- 没有接触 Notion，没有推送 main，没有启动 P08。

## 真实请求前置条件

用户已明确取消“旧 Key 必须先撤销或轮换”的 P07 前置条件。本轮将两组 Key 写入 Git 忽略的本机 `.env`，并通过 TokenBox Gateway 读取模型目录；LLM 与 Image 目标模型均返回 HTTP 200 且在目录中可见。只读 `/api/pricing` 返回模型计费配置，但没有账户剩余额度。用户授权按价格/额度信息不完整的状态继续，并完成三次最小生成请求。

本轮发出带 Key 的只读模型目录请求（LLM 和 Image 均 HTTP 200），公开价格配置请求，以及按用户授权执行的三次最小真实生成：一次短流式文本、一次结构化 JSON、一次 1024×1024 单图。三次生成均 HTTP 200；响应、Gateway requestId 与 usage 记入专项报告。账户余额查询未认证成功；实际费用未由 Provider 返回且无法可靠推算。

LLM Key 初次录入包含行末格式反斜杠，模型目录请求返回 HTTP 401；按文本换行格式去掉末尾反斜杠后，LLM 与 Image 目录请求均返回 HTTP 200。没有把错误响应正文或任何密钥写入报告。

## 检查结果

| 命令 / 检查 | 结果 |
|---|---|
| npm test | 通过，171/171 |
| npm run typecheck | 通过 |
| npm run lint | 通过 |
| npm run build | 通过 |
| 本地只读 /api/ai/status | 本轮配置后 LLM 与 Image 均已配置，模型 ID 匹配 |
| Key 模型目录 | LLM 与 Image 目标模型均可见；各 HTTP 200 |
| 公开价格配置 | LLM ratio: model_ratio=1, completion_ratio=5；Image model_price=0.14，币种/计价单位未说明 |
| 账户余额 | 未取得；`/api/user/self` 无登录会话及仅带 API Key 均返回 HTTP 401 |
| 凭据文件 | 本机 `.env` 存在且被 Git 忽略；未读取或输出任何 Key 值 |
| 三次真实生成 | 两次 LLM 与一次 Image 均成功；无自动重试 |
| 临时图片 | PNG 1024×1024、478,219 bytes；读取校验后从临时目录删除 |

## 已有代码能力与本轮改动

- 已有代码：服务端 TokenBox Gateway、角色分离 Key、流式 Chat Completions、strict JSON Schema 请求、图片请求及 URL/Base64 响应解析、超时和进程内成功用量记录。
- Mock 证据：TokenBox Gateway 测试验证了 Key / Model 角色隔离、SSE、结构化 JSON 解析、错误脱敏、图片字段解析和用量关联。
- 本轮新增：六份 P07 验证报告。
- 本轮修改：上游错误正文不再透传，只返回泛化状态错误；补充 LLM/Image 错误脱敏、超时、取消和不重试的 Mock 覆盖。
- 单独发现的工作区变化：`src/components/canvas/DotMatrix.tsx` 有未提交改动，本轮没有修改该文件。
- 真实结果与用量：见 LLM、Image、Invocation 专项报告。实际费用未提供，不作估算。

## 恢复 P07 所需事项

1. 产品验收 P07 报告及调用结果。
2. 如需核对人民币/美元实际扣费，以 TokenBox 账单为准；本地没有可确认的供应商账单成本。

已按用户指示移除旧 Key 撤销或轮换这一调用前置条件。凭据曾通过聊天提供，建议完成验收后在控制台轮换；本建议不作为 P07 完成或调用前置条件。

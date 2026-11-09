# P07 Image 真实调用报告

日期：2026-11-09  
状态：**目标模型预检成功；图片生成待确认账户额度与计价单位**

## 现有实现

- Gateway 固定使用服务端配置的 Image 模型，发送单张请求；默认参数为 1024x1024 和 b64_json。
- 响应读取 data[0]，接受 URL 或 b64_json。Base64 被包装为 data:image/png。
- Image 超时为 180 秒；客户端断开会 Abort 上游。
- TokenBox mock 测试只验证路由和响应字段。Fixture 的 Base64 不是有效图片，未测试真实字节解码、格式鉴别或图片内容。

发现的验证缺口：Base64 响应 MIME 被固定标成 image/png；URL 响应只原样返回，没有读取内容、验证状态码、字节或实际 MIME。因此当前代码不能证明目标模型返回的真实图片已被读取，也不能可靠报告它的格式。

## 未执行原因

- TokenBox Gateway 的 Image 模型目录返回 HTTP 200，包含精确目标 `gpt-image-2.6`。此为鉴权目录查询，不是生成调用。
- TokenBox 公开价格配置显示 `model_price=0.14`，但没有说明币种、计价单位或 1024×1024 参数下的实际费用；账户余额接口未登录返回 HTTP 401，额度未知。
- 用户已明确取消“先撤销或轮换旧 Key”的 P07 前置条件。本轮没有以旧 Key 状态为阻碍，但在额度与计价单位未知时没有生成图片。

公开上游价格不能替代 TokenBox 实际计费。OpenAI 价格页面列出 gpt-image-2.6 的 sunburst / flare 变体，但未证明它们与此 Gateway 目标别名的映射或供应商收费：[OpenAI 图片模型价格](https://platform.openai.com/pricing)。本报告不据此推算单张费用。

## 真实结果

| 项目 | 结果 |
|---|---|
| Gateway Invocation ID | `de2735b0-f4dd-4851-99cd-d6510741642e`（非供应商 ID） |
| Task ID | `p07-image-single`；Provider `tokenbox`；Model `gpt-image-2.6` |
| HTTP / 请求参数 | 200；单张 `1024x1024`，`b64_json` |
| 响应 MIME / 实际格式 | `image/png` / PNG，二者匹配 |
| 内容校验 | 解码后 478,219 字节；PNG 结构可读，1024×1024；测试图为纯色方块，无正式资产写入 |
| SHA-256 | `88ffb8cd3375bc4a8a32e88ae5c5831e4491e6320f9d252ca54cb8f0057c816c` |
| Provider Usage | 输入 36 / 输出 8,192 / 总计 8,228；耗时 35.940 秒 |
| 实际费用 | Provider 未返回费用；公开 `model_price=0.14` 的币种和计价单位不明，不推算 |

图片只短暂保存到系统临时目录供字节、格式和尺寸验证，验证后已删除。

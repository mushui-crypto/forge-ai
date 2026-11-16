# P0-03B 真实图片生成验收

## 结论

**Partial**。2026-11-17 在 main `44ffb2fc9ff8dd99ddb8c7a7940516dc0af465cc`（PR #35 已合并）上完成授权前预检。验收分支为 `codex/p0-03b-real-image-acceptance`。用户随后明确授权一次可能计费的生成。通过 Chrome 正常启动链路执行一次适配器派发尝试，应用记录为结果未知。用户后续确认原请求未到达 TokenBox。L2 Production 为 Pending Deployment。

## 环境预检

| 检查 | 结果 |
| --- | --- |
| FORGE AI Server | 本地 Linux 开发容器中的独立 API 进程启动成功，`GET /api/v1/health` 返回 200 |
| PostgreSQL | 复用本地测试 PostgreSQL，使用新验收数据库 `forge_p003b_19abe0d6`。连接检查和 29 项迁移通过 |
| RustFS / S3 | 复用本地 RustFS，使用专用私有桶 `forge-p003b-19abe0d6`。对象写入与回读字节一致，已移除探测对象 |
| Media Worker | Linux cgroup v2 解码器与现有独立 Promotion Worker socket 均用本地合成 PNG 校验通过。该图片只用于探测 |
| Model Gateway / Scheduler | 正常开发配置启用 Workflow Text 和 Image，图片派发上限 1 次／项目，并发上限 1。付费授权前 `FORGE_AI_ENABLED=false` |
| 凭据 | TokenBox 密钥通过 Linux 服务进程读取服务端配置 |
| Chrome / 权限 | 用 Computer Use 在已打开的 Chrome 中登录专用测试账号，创建并绑定私有草稿 `d0785fca-31fb-4491-b7c0-32bfe573cdaa`。预检通过，显示 2 个节点、1 个图片生成节点及剩余额度 1 / 1。匿名请求和测试库另一账号读取预检草稿分别返回 401 和 404 |
| 本地检查 | 类型检查、Lint、生产构建及 Gateway / 图片执行器定向测试 14 项通过 |

## 供应商预检与授权参数

TokenBox 的服务端图片角色 `GET /v1/models` 返回 HTTP 200，列出实际模型 ID `gpt-image-2.6`。官方接口支持 Bearer 认证与同步图片生成，可请求 Base64 图片。文档给出 `1024x1024` 示例，目录没有返回本模型当前尺寸清单。P07 历史记录已验证该模型使用此尺寸成功生成。 [TokenBox 图片 API](https://tokenbox.you/docs/models/image.html) · [P07 历史验证](../../audits/p07-live-provider-validation/image-live-test-report.md)

- 请求为 `POST https://tokenbox.you/v1/images/generations`，从浏览器草稿 Workflow 确认启动 1 次。
- 参数为 `model=gpt-image-2.6`、`n=1`、`size=1024x1024`、`response_format=b64_json`，使用古堡城门概念图提示词。
- 适配器等待上限 180 秒。拒绝、限流、无效响应和结果未知走现有错误分类。网络超时或上游不可用可能已计费，优先按原 Invocation 核对。
- 公开计费接口返回 `model_price=0.14`，可读信息未确认币种、计费单位或账户实际扣费，无法给出可靠单张价格。本轮调用的用量、账单和实际费用未由供应商返回。

## 真实运行记录

所有时间为北京时间（UTC+8）。

| 项目 | 实际记录 |
| --- | --- |
| 项目／草稿 | `d0785fca-31fb-4491-b7c0-32bfe573cdaa` |
| Workflow Run | `af4f9e33-af6c-5aa3-9214-d35220b7ec00`，浏览器启动 API 返回 HTTP 202，状态 `paused` |
| Task Run | `6f4c45b0-fcce-5ec5-a2d6-a75e45f82055` |
| 图片 Node Run | `64b4d0a2-9b39-575d-9c56-3f9444732e85`，Attempt 1 为 `outcome_unknown`。Prompt 输入节点成功 |
| Invocation | `836e25e0-cdb9-4868-bf93-992c81589c00`，项目和任务记录均统计为一次图片适配器派发尝试 |
| Provider / 模型 | TokenBox / `gpt-image-2.6` |
| 起止与耗时 | 2026-11-17 01:02:46.627 至 01:02:51.744，共 5.117 秒 |
| 供应商结果 | 适配器分类 `unavailable`，Provider Request ID、HTTP 状态、响应内容及用量未取得。用户后续确认原请求未到达 TokenBox。应用日志没有供应商侧回执 |
| 图片规格 | 请求 1024×1024、单张、Base64。实际图片尺寸、格式和 SHA-256 无结果可核验 |
| Output / Material / 对象 | 图像 Output 0、Material 0、该项目私有存储前缀下对象 0。唯一 Output publish 收据属于已提交的 Prompt 文本 |
| Image Promotion / AssetVersion | 图片资产化与幂等验证未执行。AssetVersion 0 |
| 重启与回读 | 将派发开关恢复为关闭后重启专用 Linux API。Chrome 刷新后在原草稿中回读同一 Run、`paused` 状态、历史和未知结果提示。重启后仍为一个 Invocation，无新派发 |

## 问题定位与处理

异常出现在 Linux API 的 TokenBox 图片适配器调用阶段，早于图片解码、对象写入和资产化。复现记录是获授权的那次 Chrome 启动。预期是在同一 Run 下返回有效图片并提交媒体 Output，实际仅获得 `unavailable` 和未知结果。随后从同一 Linux 容器做只读模型目录核验，返回 HTTP 200 并列出 `gpt-image-2.6`。用户后续确认原请求未到达 TokenBox。应用日志仅记录 `unavailable`，具体传输故障点待定位。已确认本地未出现图片对象、图片 Output、Material 或 AssetVersion，供应商账单仍待核对。保留原 Invocation 和 Run，应用侧派发尝试共一次，按用户核对结果，TokenBox 收到 0 次。

预检时首次启动在容器 `/run` 直接执行脚本失败，改用 `/bin/sh` 读取后通过解码器、Promotion socket 和健康检查。付费调用未暴露可证实的仓库代码缺陷，本次交付仅含验收报告。后续如需再次尝试，先核对供应商用量或联系支持，并取得新授权。

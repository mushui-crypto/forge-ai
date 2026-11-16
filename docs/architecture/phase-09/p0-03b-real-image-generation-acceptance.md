# P0-03B 真实图片生成验收

## 结论

**Real Provider Verified**。2026-11-17 从 PR #35 已合并的基线 `44ffb2f` 开始验收。原尝试因系统代理上游 TLS 证书校验失败，未到达 TokenBox。修复验收 API 的出口并完成只读核验后，在同一 Chrome 草稿发起一次新授权的真实调用，成功生成并持久化图片、手动创建资产 v1、验证幂等和重启回读。合计两次本地 Invocation，TokenBox 收到并成功返回一次。L2 Production 为 Pending Deployment。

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

## 首次尝试记录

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

预检时首次启动在容器 `/run` 直接执行脚本失败，改用 `/bin/sh` 读取后通过解码器、Promotion socket 和健康检查。付费调用未暴露可证实的仓库代码缺陷，本次交付仅含验收报告。后续新调用已取得单独授权，见续验记录。

## 续验：传输诊断与修复

原 Invocation 的开始时间为 01:02:46.627。Docker Desktop 同时记录将 TokenBox TLS 连接转交给系统 HTTPS 代理。代理在 01:02:47.237 至 01:02:51.687 之间反复记录其上游节点连接因 `x509: certificate is not standards compliant` 失败。Docker 连接于 01:02:51.737 关闭，随后应用记为 `unavailable`。这与用户核对的「原请求未到达 TokenBox」一致。

仅为本次本机验收 API 配置一个仅监听回环、仅允许连接 `tokenbox.you:443` 的 CONNECT 出口。TLS 仍由 Node 端到端验证，系统代理与其他服务进程配置不变。使用 API 的 Linux UID 和当前 TokenBox 图片角色做只读验证时，TLS 1.3 认证成功，两次 `GET /v1/models` 均 HTTP 200 且包含目标模型。对图片生成路径使用只读 GET，收到 HTTP 404 及 `invalid_request_error`，证实抵达目标 API。生成仍使用官方指定的 POST。旧尝试消耗了一个本地派发名额，验收项目上限临时设为 2，预检显示余量 1。


## 续验：真实生成与持久化

| 项目 | 验证结果 |
| --- | --- |
| 工作台操作 | Computer Use 操作用户已打开的 Chrome。复用原私有草稿和已绑定的图片 Workflow，预检后确认新运行一次 |
| 目标模型及请求 | TokenBox `gpt-image-2.6`，`n=1`、`size=1024x1024`、`response_format=b64_json`。石堡城门提示词 |
| Workflow Run / Task Run | `6e3ad7b8-af28-580c-ae6c-348854165e08` / `f66614ce-a3b5-5c71-8e6a-99095f4a2684`。Run 和两个节点均成功 |
| 图片 Node Run / Invocation | `2d7e55d9-1ed6-5af8-a57d-405697911083` / `d7b73209-cbce-4d8d-8949-21aab2e97a9b`，成功 |
| Provider Request ID | `c8cfd837-d345-48a6-9264-51ffc0147096` |
| 生成耗时 | 北京时间 01:11:16.788 至 01:13:47.082，共 150.294 秒 |
| 用量及费用 | 输入 51、输出 8,192、合计 8,243 tokens。供应商未在响应中返回实际扣费金额 |
| 图片规格 | PNG 1024×1024，2,127,053 字节，`simulation=false` |
| Output / Material | `71b9d697-18c3-4e2a-b26e-b6b6e9203d9c` / `1a35d3c4-0693-4f56-b6b4-9fc77e1dd93d`。核对已提交的 Node Run、Output 和 Material 引用 |
| 存储和内容校验 | 该项目的私有对象前缀内恰有 1 个对象。对象、Material、Output 与经认证 API 回读原图的 SHA-256 一致，为 `d90f066555f505f2cab83db6fc4e613cea3cbe504a972b5229db68695416b385` |
| 资产化 | 保存前 AssetVersion 为 0。Chrome 中点击「保存为新资产」后，经现有独立 Media Worker 校验并返回 HTTP 201。「古堡城门 · P0-03B」资产 `07c50bd8-443d-4e34-aa1a-684ae73ce1cf`，v1 `54cffa0c-f079-459d-bd30-848e6f57de16`，引用同一 Material |
| 幂等与权限 | 用临时签发的同一测试 owner 会话重放同一 Promotion 内容两次，两次均返回同一 v1。撤销临时会话。无权限测试账号读取原图、读资产历史、提交 Promotion 均返回 404 |
| 恢复 | 关闭派发并重启专用 Linux API。Chrome 沿用登录会话刷新、重新打开原草稿和 Workflow 历史，读回同一 Run、成功节点、「已保存为资产」及原图。重启后的新测试 owner 会话经 API 读回原 Output 与唯一资产 v1。Invocation 仍为 2 条 |
| 检查 | 类型检查、Lint、生产构建及 Gateway / 图片执行器定向测试 14 项通过 |

验收 API 已恢复关闭模型派发、原项目派发上限和原环境代理设置。保留两个原始 Invocation 以供审查。本轮修复限本机验收出口，仓库交付为报告与脱敏证据。PR #36 已合并，最终报告经后续 PR 提交。

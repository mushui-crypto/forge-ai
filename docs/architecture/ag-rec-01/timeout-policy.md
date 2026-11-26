# AG-REC-01B · Director 文本流超时策略

在 AG-REC-01 的结构化正文、续写和最终文字回复中，累计执行时间不再触发中止。Runner 在派发时标识可输出正文的调用，TokenBox Adapter 为这类调用设置分阶段的等待上限。分离协议的 Markdown 正文使用同一机制。生产配置仍为 `FORGE_DIRECTOR_SEPARATE_CONTENT=false`。

## 超时与配置

生产容器只读核对时，结构化流与 Markdown 的旧时限环境变量均未显式设置。所有参数均以毫秒配置。响应头时间从派发开始计算，覆盖连接和发送阶段；收到响应头后，另起首个有效增量计时。

| 阶段 | 当前结构化正文默认值 | 分离协议 Markdown 默认值 | 配置 |
| --- | --- | --- | --- |
| 单次连接尝试 | 30 秒 | 30 秒 | TOKENBOX_DIRECTOR_CONNECT_MS |
| 等待 HTTP 响应头 | 120 秒 | 90 秒 | TOKENBOX_DIRECTOR_CONTENT_HEADERS_MS |
| 响应头至首个有效增量 | 120 秒 | 90 秒 | TOKENBOX_DIRECTOR_CONTENT_FIRST_MS |
| 两个有效增量之间 | 60 秒 | 45 秒 | TOKENBOX_DIRECTOR_CONTENT_IDLE_MS |
| 正文流的累计执行时间 | 无固定上限 | 无固定上限 | 旧 TOKENBOX_DIRECTOR_CONTENT_TOTAL_MS 对正文不再生效 |

结构化正文优先使用 Director 的空闲配置，再兼容已显式设置的 TOKENBOX_STRUCTURED_STREAM_IDLE_TIMEOUT_MS。通用结构化控制请求仍使用 TOKENBOX_STRUCTURED_STREAM_TIMEOUT_MS。执行决策的工具步骤、制作画布指令生成及结构化交付收据继续走各自的有界调用。普通对话在原协议下由同一模型请求决定意图并生成正文，因此该决策流必须在判明意图之前就允许持续生成。后续实际工具调用独立计时。

有效进展来自 TokenBox 首个候选的非空白字符串 `delta.content` 或 `delta.reasoning_content`。Markdown 中的空白仍写入正文。推理只更新计时和计数，正文、检查点及 Trace 均不包含推理文本。SSE 注释、ping/heartbeat/keepalive 事件、空 delta、元数据和 usage 不续期。收到 DONE、上游断流、输出截断、取消或空闲超时后，适配器结束读取、清理计时器并归还并发名额。模型输出 Token 预算、正文长度和既有的响应校验继续适用。

## 调用链检查

| 层级 | 检查结果 |
| --- | --- |
| 浏览器与 API | 提交写入队列后返回 202。页面约每 1.5 秒重新读取已持久化的会话状态。浏览器 15 秒请求时限、API 收请求头 15 秒、收请求 30 秒和 keep-alive 5 秒均约束单次 HTTP 交互。刷新或离开只中止读侧轮询。 |
| 生产反向代理 | 只读检查运行中 Caddy 的 FORGE 路由，两处 reverse_proxy 均未显式设置 stream_timeout 或上游 transport 超时。浏览器和 API 之间不转发模型 SSE。 |
| Worker 与租约 | API 进程中的 Worker 独立执行。30 秒租约每秒续期，续期失败、请求取消或进程退出进入现有控制与恢复路径。终态清除租约所有者、到期时间及心跳。会话失效、权限撤销和进程关闭仍可结束执行。 |
| Provider HTTP / SSE | 生产进程使用 Node 22.23.5 内置 Undici 6.29.1，直接连接 tokenbox.you。该版本默认连接超时 10 秒，可能早于应用的 30 秒上限。内置响应头和响应体默认值为 300 秒，其中响应体限制连续数据间隔。已收到的有效增量由应用单独计时。 |
| 其他固定时限 | 独立 TokenBox 网关路由中的 120 秒和非流式 structured 的 120 秒不在本次 Director 正文链路上。图片使用 imageRequestTimeout，Asset Skill Worker 客户端有独立 20 分钟预算。Workflow 和具体工具继续使用原有执行适配器。 |

## 验收与限制

- 模拟时钟验证生产协议的结构化正文经历 650 秒，其中每 50 秒有有效增量。独立 Markdown 正文持续输出 640 秒。两者均跨过 120、300、600 秒并完整结束。模拟 Provider 的并发上限为 1，首个长请求结束后第二个请求可以立即派发。
- 模拟连接未建立、新连接正常建立、等待响应头、等待首段和已有推理后的空闲。空白、usage、空 delta 与网络保活连续到达时，60 秒触发中止。连接成功后的连接计时和收到响应头后的头部计时均不会误杀正在生成的请求。
- 真实 API、Worker、隔离 PostgreSQL 和模拟 SSE 集成回归覆盖完成持久化、刷新回读、取消保留部分正文、硬终止恢复、重复请求键和并发续写。终态查询验证 lease_owner 和 lease_expires_at 已清空。Chrome 验证恢复、转换入口与 Artifact 交互。
- 超过十分钟的场景使用虚拟时钟。没有对生产 TokenBox 发起付费请求，第三方内部的执行或网关限制无法据此确定。连接配置提供应用级上限，不能延长底层 HTTP 客户端自身的连接等待。HTTP 客户端可复用已释放的空闲连接。

本地定向回归首轮 58 项通过、1 项因需要专用 Workflow 数据库而跳过。随后创建隔离数据库，单独运行该组，父用例及 3 个子用例全部通过。类型检查、Lint、生产构建和 Chrome Director 验收均通过，真实模型调用为 0。

全仓运行 801 项，783 通过、12 跳过、6 失败。六个失败用例与 AG-REC-01 已记录的基线一致，涉及四个历史迁移 checkout、知识上下文关键词断言和旧交付措辞断言。另行复跑虚拟时钟用例，确认取消后释放模拟上游读取器，并发上限为 1 时仍可立即发起下一调用。

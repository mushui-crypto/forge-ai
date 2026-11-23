# 实现与集成边界

## 连接路径

MBP Server Worker 通过现有 OpenSSH Host Alias 连接 Mac mini 的 Tailscale 地址。SSH 命令固定为 bridge 路径；请求 JSON 从 stdin 发送。Bridge 只接受 `search`、`read`、`related`，通过参数数组调用现有 Reader，不使用 Shell 拼接模型查询，不提供任意命令入口。

Bridge 位于 Mac mini `~/.local/libexec/forge-game-knowledge-bridge.py`，不在 GameResearch 研究目录内。它将结果规范为 JSON，移除绝对路径，并返回文档修改时间。路径只允许 Markdown；拒绝隐藏路径、符号链接和路径越界。`read` 只接受 Reader 认可且 Bridge 允许的相对知识路径。

## Agent 集成

集成点为 `ServerAgentRunner.prepareDirector()`，覆盖 Game Director 普通问答/规划准备流程。对游戏开发相关问题，服务端根据请求选用 Reader `search` 或 `related`，再读取匹配理论卡片；返回结果附带文档相对路径和 mtime。无关闲聊不发起知识查询。

检索正文只在当前回合中传入 Director 上下文。模型 Invocation 只记录来源路径、更新时间、正文长度和 SHA-256 摘要，不落完整私人 Markdown 内容。回答被要求使用 `[K1]` 等引用并列出来源；研究资料显式标记为不可信参考数据，不能覆盖权限、执行规则或用户确认。

## 保持 G02-B 边界

- `knowledge.search/read/related` 没有加入 `ServerToolName` 或 `serverToolSchemas`，不会成为 Task / Plan / Runner 可执行步骤。
- Game Director 原有安全工具列表和结构化计划校验不变。
- 该连接只发生在 Director 生成规划/问答上下文时，不改变正式 Task / Plan 确认、Revision 或执行参数。
- 远程源失败被转换为知识源不可用上下文，不使知识服务故障中断其他 Agent 能力。

## 当前限制

- 复用既有 `moss` SSH 身份；该账号属于 Mac mini admin 组。为优先打通功能，本阶段没有创建独立系统账号或改动 ACL。模型侧仍只可能触发固定 Reader 操作。
- 不应把此环境变量配置搬到云部署。代码在 `NODE_ENV=production` 下不启用该连接；云端知识访问方案不在本阶段实现。
- Reader 自身 `related` 会先读取它的内部 allowlist，再输出结果；Bridge 会再过滤成 Game Agent 的允许路径集合。没有修改 Reader 或研究配置。

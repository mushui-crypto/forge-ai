# G03-B 快速接通实现记录

当前分支 `codex/g03-b-quick-knowledge-connect` 在 Game Director 的服务端问答与规划准备阶段增加本地只读知识上下文。

连接路径为：MBP Server Worker → 固定 OpenSSH Host Alias → Tailscale → Mac mini 上的固定 bridge → 现有 `agent_knowledge.py`。模型只收到经过限制的检索内容与来源，不会收到 SSH 命令、SSH 凭据或 Reader 调用能力。

详细内容：

- [本地启用配置](local-config.md)
- [连接与验收记录](verification.md)
- [实现与边界](implementation.md)

当前只供 MBP 本地开发模式使用。没有合并、部署或调用付费模型。

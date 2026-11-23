# 本地启用配置

## 前置条件

- MBP 的 `~/.ssh/config` 中存在可用的 `moss-mac-mini` Host Alias，且 MBP 到 Mac mini 的 Tailscale 网络可用。
- SSH 公钥认证可在 BatchMode 下使用。
- Mac mini bridge 位于 `~/.local/libexec/forge-game-knowledge-bridge.py`，由 `moss` 用户只读调用 Reader。
- 本地 Agent Server 以开发模式启动；`NODE_ENV=production` 时 Knowledge Adapter 禁用。

## 环境变量

在本地、未提交的服务端环境配置中设置：

```dotenv
FORGE_KNOWLEDGE_ENABLED=true
FORGE_KNOWLEDGE_ALLOWED_ACTOR_ID=<开发者的 identity user ID>
# 可选；默认 moss-mac-mini
FORGE_KNOWLEDGE_SSH_HOST=moss-mac-mini
```

可登录后通过 `GET /api/v1/auth/me` 获取当前用户信息中的 ID。改动后重启 Agent Server。不要将这些值放进前端环境变量。

Adapter 连接失败时会把错误作为非致命知识源状态交给 Director，其他对话与 Agent 能力继续运行。当前不修改 SSH 配置，也不保存 SSH 私钥或口令。

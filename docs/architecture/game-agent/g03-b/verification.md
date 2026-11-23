# 连接与验收记录

## Mac mini Reader 直连

MBP 通过已有 `moss-mac-mini` SSH Host Alias 调用 Mac mini bridge；bridge 再以固定 Python argv 调用现有 `agent_knowledge.py`。无 stderr，退出码为 0。三项结果均经过 Adapter 解码为稳定 JSON：

| 操作 | 返回 | MBP Adapter 耗时 |
| --- | --- | ---: |
| `search`：`动作与战斗`，`理论卡片` | 1 条；`18-玩法理论/理论卡片/动作与战斗.md` | 337 ms |
| `read`：`18-玩法理论/理论卡片/动作与战斗.md` | 1 篇，4,700 字符；mtime `2026-11-23T13:53:55.781337+08:00` | 321 ms |
| `related`：`核心循环 反馈 失败`，limit 5 | 5 条，包含动作与战斗卡片 | 228 ms |

直连前审查 Reader 发现该 CLI 接口读取受限目录且没有写入或命令执行；`read --json` 返回对象，`search/related --json` 返回数组。Bridge 针对 Reader 输出做归一化并移除 `absolute_path`。

## 场景验证

- 场景 A：真实 Reader `search` 后 `read`，Director 上下文组装器返回动作与战斗理论卡片、mtime 和正文；未调用模型服务。上下文 5,570 字符。
- 场景 B：真实 Reader `related` 后按需 `read`，上下文引用动作与战斗、平台与移动、理论复用索引；上下文 13,465 字符。Reader 当前相关结果较宽，模型需要保留各文档的适用范围。
- 场景 C：将连接目标设为不可达地址并设定 800 ms 超时，返回 `TIMEOUT` 与 `KNOWLEDGE SOURCE UNAVAILABLE`；Director 继续通过假 Provider 完成普通回答。
- `scripts/p085-d-agent-api.test.mjs` 通过真实 `KnowledgeAdapter` 连接 Mac mini，并以假 Provider 执行了 Director Worker 的 A/B/C 流程。验证回答引用实际来源，Trace 不保存正文，知识工具没有进入正式 Server Tool Schema。

## 自动化结果

- `node --experimental-strip-types --test scripts/g03-b-knowledge.test.mjs`：4/4 通过。
- `scripts/p085-d-agent-api.test.mjs`：在临时 PostgreSQL schema 中以真实 Reader + 假 Provider 执行，1/1 通过；临时 schema 已删除。
- `npm run typecheck`：通过。
- `npm run lint`：通过。
- `npm run build`：通过；Vite 报告既有的 `ServerModeWorkspace` JS chunk 大于 500 kB 提示。
- `node --check scripts/p085-d-agent-api.test.mjs`：通过。
- 直接使用共享 PostgreSQL 测试 schema 时，迁移报 `relation "production_batches" already exists`；随后使用独立临时 schema 完成同一集成测试，没有清理或覆盖共享测试数据。

## 原始知识文件

真实 Reader `search/read` 读取动作与战斗卡片；`related` 还返回 Reader 授权范围内的动作与战斗、平台与移动及理论复用索引资料。没有直接写入或修改 Mac mini 的原始 Markdown。模型调用均由假 Provider 完成，没有付费请求，也没有写入生产环境。

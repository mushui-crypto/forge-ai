# D03-E01 专项和回归证据

| 检查 | 结果 |
|---|---|
| E01 独立专项 | 2 通过，0 失败，0 跳过 |
| 串行回归中的非 P09-D 用例 | 240 通过，0 失败，0 跳过，包含 E01、既有 Agent Runtime、D03-A～D、Canvas、D02、Workflow |
| P09-D / D01 关键 Fixture 单独复跑 | 11 通过，0 失败，0 跳过 |
| 工程 | TypeScript、ESLint、Production Build、Git Diff Check 通过 |

上述回归合计 251 项，专项中的两项也计入 240 项。串行回归初次覆盖 P09-D 时未为测试 Worker 提供图片解码必需的 cgroup v2，P09-D 下有 5 个失败用例及 1 个父测试失败。使用网络隔离的 Linux Fixture 容器内部 cgroup v2 子树后，P09-D 完整复跑通过。保留首次日志，未放宽媒体隔离门禁。

E01 的 PostgreSQL 数据库由 Fixture 创建，S3 使用本地容器。规划先执行一次 Stub，随后现有 Agent Worker 读取三个上下文工具。测试直接核对已持久化 Invocation、版本、依赖顺序、注入文本、viewer 摘要和写入计数。真实付费 Provider 与正式生产媒体验收不属于此轮测试。

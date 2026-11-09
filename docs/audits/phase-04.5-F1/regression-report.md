# 工程回归报告

| 命令 | 结果 |
|---|---|
| `npm test` | PASS：156 tests，156 passed，0 failed，0 skipped |
| `npm run test` | PASS：156 tests，156 passed，0 failed，0 skipped |
| `npm run typecheck` | PASS |
| `npm run lint` | PASS |
| `npm run build` | PASS：Vite 6.4.5 production build；主 JS 473.88 kB，低于 500 kB 阈值；Workflow 独立 chunk 26.69 kB |
| `npm run test:browser:f1` | PASS：独立 Chrome，F1 A–N、窄屏、旧 Key 监控 |
| `npm run test:browser:e1` | PASS：独立 Chrome，Agent/TaskRun、输出来源、刷新恢复、隔离、双标签幂等 |

F1 修正增加了 TaskService 与 WorkflowService 的同锁读取入口。现有 Web Locks 并发和 Service 操作回归全部通过；未删除或跳过测试。

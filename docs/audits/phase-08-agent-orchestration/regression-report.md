# Regression Report

日期：2026-11-10

## 工程检查

| 命令 | 结果 |
|---|---|
| `npm test` | 通过，176/176 |
| `npm run typecheck` | 通过 |
| `npm run lint` | 通过 |
| `npm run build` | 通过，Vite production build 成功 |
| `npm run test` | 通过，176/176（按要求第二次执行） |

## 浏览器回归

以下用例在最终顺序复核中均退出码 0：

| 命令 | 结果 |
|---|---|
| `npm run test:browser:e1` | 通过：生命周期、刷新恢复、项目隔离、旧存储退役、双标签幂等 |
| `npm run test:browser:f1` | 通过：Workflow 定义与依赖、审核操作、重试、幂等启动、双标签锁与 revision 冲突、刷新、隔离 |
| `npm run test:browser:g1` | 通过：Review 列表与详情、批准/拒绝/请求修改、AssetVersion、Workflow/TaskRun、刷新、隔离 |

R1 的真实 Chrome + TokenBox 运行证据见 `real-tool-execution-report.md`。浏览器回归脚本本身不代表供应商调用；真实模型请求只按模型调用报告列出的 Request ID 计数。

# P08.5-B Local Mode 浏览器回归

## 测试方式

使用 Chrome 156.0.8078.80 的独立临时 Profile、独立 Vite origin 和测试项目；测试结束后删除临时 Profile。没有连接 PostgreSQL、没有使用个人 Chrome IndexedDB，没有清理或重置任何既有项目。新增的浏览器重启测试在同一临时 Profile 中关闭整个 Chrome 进程，再启动 Chrome 并读取原项目，随后清理该临时 Profile。

## 项目与 IndexedDB

| 检查 | 结果 | 证据 |
|---|---|---|
| Project 列表、创建、编辑与切换 | 通过 | `npm run test:browser:project` |
| 刷新后 Project 和 Service 状态 | 通过 | E1/F1/G1/Project/I1 浏览器脚本 |
| 完整关闭并重启 Chrome 后 Project 恢复 | 通过 | `browser-evidence/local-mode-before-browser-restart.png`、`local-mode-after-browser-restart.png`；测试项目 ID 在两次进程中一致，`project.list()` 找到该 ID |
| 项目隔离 | 通过 | E1、F1、G1、I1 的两个项目浏览器检查；另一项目无法看到对应任务、Workflow/Review/导出数据 |
| IndexedDB 升级与并发锁 | 通过 | P045-B03：v2→v3 数据保留、双标签串行、刷新、失锁及 blocked upgrade |

## Local 核心业务

| 领域 | 结果 | 本轮实际证据与边界 |
|---|---|---|
| Canvas | 通过 | Canvas Agent UI 选择对象、创建并完成 Mock TaskRun；Task 与 TaskRun context snapshot 指向同一来源对象；刷新后状态恢复；Ashfall 项目隔离。脚本定位器对齐当前 UI，没有恢复旧控件 |
| Asset / AssetVersion | 通过 | D1 Chrome A–L 矩阵通过：版本历史、垃圾箱恢复、永久删除、历史 Task/Review/Canvas 引用、刷新、共享素材保护、删除失败状态及重试、项目隔离 |
| Agent / TaskRun | 通过（Mock） | Task 计划、确认、成功 TaskRun、AssetVersion 来源、刷新和恢复、项目隔离通过；不代表 Live/ModelInvocation |
| Workflow | 通过 | Definition、依赖、执行、审核等待/恢复、重试、刷新和隔离通过 |
| Review | 通过 | 审核列表/详情、批准/拒绝/要求修改、TaskRun/Workflow/AssetVersion 关联、刷新与隔离通过 |
| Export UI | 通过 | 独立 Chrome 首次加载项目资产；原文件与 ZIP+manifest 均实际下载并校验；manifest 来源、刷新后导出历史和 source snapshot 可追溯 |
| H1 Schema Upgrade fixture | 未通过 | 旧完整 H1 用例在 v3→v4 fixture 创建 ExportRecord 时返回 `STORAGE_UNAVAILABLE`，尚未进入 Export UI；P08.5-A clean-main 已记录该失败，不影响上面的 fresh-profile UI 用例 |

![Local Mode Project 在关闭浏览器前](./browser-evidence/local-mode-before-browser-restart.png)

![同一测试 Profile 重启 Chrome 后 Project 仍在](./browser-evidence/local-mode-after-browser-restart.png)

![Asset 永久删除失败状态](./browser-evidence/asset-delete-failure-state.png)

![Canvas Agent TaskRun 来源对象关联](./browser-evidence/canvas-agent-task-linked.png)

![Export ZIP 与 manifest 下载](./browser-evidence/export-zip-manifest-ready.png)

![I1 Asset 页面](./browser-evidence/local-mode-assets.png)

![I1 Workflow 页面](./browser-evidence/local-mode-workflow.png)

![I1 Review 恢复页面](./browser-evidence/local-mode-review-recovered.png)

![I1 Export 页面](./browser-evidence/local-mode-export.png)

## 已知失败和归因

- **H1 Schema Upgrade fixture**：旧完整测试在 v3→v4 fixture 创建导出记录时报 `STORAGE_UNAVAILABLE`；clean-main 基线已复现。本轮没有切换 Local Service Graph；全新 Profile 下的 Export UI 与下载路径单独通过。
- **P045-B04**：Canvas 服务流程返回 `REVISION_CONFLICT`；clean-main 基线已复现。
- D1 与 Canvas Agent 的过时定位器已更新到当前控件；更新后的对应专项浏览器测试通过。

没有发现 PostgreSQL Repository 对 IndexedDB 的写入、双写或数据覆盖；本阶段 PG Repository 不接入浏览器 Service Graph。本轮要求的 Asset Lifecycle、Export UI、Canvas Agent 三个专项均通过。旧 H1 Schema Upgrade fixture 和 P045-B04 基线失败分别记录，不归因本轮。

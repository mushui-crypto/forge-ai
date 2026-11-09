# Phase 02–04 测试结果

**运行日期：** 2026-11-08  
**浏览器：** 本机 Chrome headless，1440×1000，隔离临时 profile。  
**AI/图片执行：** 全部为 Mock；没有真实模型 API 请求或真实文件导出。

## 自动化命令

| 命令 | 结果 | 实际覆盖 / 结果 |
|---|---|---|
| `npm test` | 通过：35/35 | Execution Domain、Phase 04 模型、TokenBox Gateway 及 Design System 测试；包括依赖排序/环检测、人工审核、失败重试、取消保护、项目隔离、遗留存储保护、Canvas Undo/Redo 与 lineage 等。 |
| `npm run test:browser` | 通过 | 浏览器回归摘要：plan、game、version、workflow retry、reload、Canvas→asset undo/redo、dialog focus、storage protection。 |
| `npm run test:browser:p05` | 通过 | 浏览器回归摘要：编辑器节点与连接、项目隔离、统一 Workflow 状态、审核、后台继续执行、资产来源、旧版 Mock 生成、损坏存储保护。 |
| `npm run test:browser:phase-02-04` | 通过：18/18 | 本轮跨阶段审计脚本。18 项全通过，但其中 2 项特意断言 P03“规范未保存/版本未接入”这一问题确实存在；“通过”表示证据断言成功，不表示 P03 功能验收通过。原始明细在 [`browser-results.json`](./browser-results.json)。 |
| `npm run typecheck` | 通过 | `tsc --noEmit`。 |
| `npm run lint` | 通过 | ESLint `src` 与 `vite.config.ts`。 |
| `npm run build` | 通过 | Vite production build 成功；主入口 JS 466.93 kB；构建未报告超 500 kB chunk 警告。 |

## 本轮浏览器审计的 18 项

- **通过（正常业务链）：** 主工作区加载；Canvas 对象加载/项目本地存储；Canvas Mock 生成与 TaskRun/结果对象关联；保存为正式 Mock Asset/Version 与 ArtifactReference；刷新恢复 8 个 Canvas 对象；P04 模板复制/编辑器打开；Agent 创建项目范围 Task/TaskRun/WorkflowRun；Human Review 批准并生成资产 Artifact；Workflow/审核/资产关系刷新恢复。
- **通过（问题确认）：** P03 六个屏幕均可打开；点击“保存规范”未写入主资产数据；点击“创建新版本”未写入主资产数据；比较、演化、生命周期视图只读呈现静态演示状态。
- **通过（运行诊断）：** 最终页无破图、无未捕获控制台/运行时错误、无失败网络资源、无非预期 HTTP 错误。浏览器自动请求 favicon 的 404 被脚本单独忽略（本轮最终诊断未发现需忽略的非预期资源）。

刷新恢复第一次出现失败，是脚本错误等待 Canvas 页面上的 `.app-shell`。Canvas 使用独立 `.canvas-workspace`；改为等待实际 Canvas 对象，并确认 `performance.timeOrigin` 改变后重载，第二次实测成功。该项不计作产品缺陷。

## 手动 / 静态检查

实际启动应用并检查主项目、画布、P03 原型、Workflow Studio、Agent 计划、Human Review、批准后的资产详情。截屏保存于 [`screenshots/`](./screenshots/)；报告没有把仅有组件或截图的功能标记为功能通过。

已覆盖的核心验证：

1. P02 Canvas Mock 结果有独立对象 ID，Source 中含 Task/Run 线索，ArtifactReference 关联 TaskRun 和 CanvasObject；另有主应用 AssetVersion 引用。
2. P04 Task 与 TaskRun 项目范围一致，WorkflowRun 指向所属 TaskRun；批准后 WorkflowRun succeeded，生成的 Asset 有关联 Artifact，刷新后关系仍存在。
3. P03 视觉页面可访问，但存储操作无效的负向结果有真实浏览器证据。

## 未覆盖 / 暂不适用

- 未完成用户指定的 SoulPact 连续 E2E：主应用没有该 Project，且 P03 尚无共享存储；不能用 Ashfall 的局部成功替代。
- **未测试 UI 交互：** Canvas 平移/缩放/适应、所有对象多选和拖动、文本/图片新增、对象分组业务行为、文件上传内容、继续迭代；P04 模板搜索/筛选/详情、删除/复制/拖动节点、参数编辑、暂停/恢复/取消/单节点 UI 重试的完整控件矩阵。
- **未验证实际文件：** 真实生成图片、文件像素规格、PNG 编码、目标引擎、真实导出文件和资产回传。演示预览来自本地静态资源。
- **不适用：** 真实 LLM、远端模型网关、数据库持久化。本轮验收限定在当前 Mock Demo，没有请求真实模型。

测试详细证据截图清单和分级问题见 [integration-audit.md](./integration-audit.md) 与 [issue-list.md](./issue-list.md)。

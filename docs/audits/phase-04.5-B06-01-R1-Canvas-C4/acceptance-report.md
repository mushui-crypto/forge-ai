# Canvas C4 全量验收记录

日期：2026-11-09  
范围：Canvas C1 交互联动、C2 素材持久化与恢复、C3 Service 接线和退役、C3-R1 资产结果恢复、C3-R2 删除与来源快照。此报告记录代码验收，不替代产品方最终验收。

## 结论

本轮 Canvas 技术验收场景全部通过。没有发现阻断 Canvas 当前实现的失败项。P04.5 Asset 页面 D1 不属于本次 Canvas 验收范围。冻结领域契约缺少 `canvasSource` 结构化快照字段，C3-R2 已将最小修订作为建议记录在 `docs/audits/phase-04.5-B06-01-R1-Canvas-C3-R2/contract-gap-proposal.md`，冻结的 08–12 文档未被静默修改，仍需按正式流程纳入契约。

## 实际验证

### 自动化及工程检查

| 命令 | 结果 |
|---|---|
| `npm test` | 134 passed，0 failed，0 skipped |
| `npm run typecheck` | 通过 |
| `npm run lint` | 通过 |
| `npm run build` | 通过；最大 JS chunk 490.88 kB |
| `npm run test:browser` | 通过：Agent 工作流、CanvasObject→TaskRun、重复提交幂等、刷新恢复、项目隔离、焦点和存储保护 |

### 独立 Chrome / 真实浏览器

全部脚本使用独立 Chrome 测试环境运行。结果：

- `canvas-c2-browser.mjs`：素材上传、刷新、共享引用、替换、删除和项目隔离通过；中断操作可幂等恢复。
- `canvas-c2-r1-browser.mjs`：刷新自动恢复、手动修复、120 条待恢复操作完整处理、项目隔离通过。
- `canvas-c2-r1-fault-browser.mjs`：QuotaExceeded 回滚、Guard 失效后拒绝写入、恢复重试通过。
- `canvas-c3-browser.mjs`：Document / MaterialRef / Agent 任务刷新恢复、生成、Undo/Redo、旧 Key 隔离通过。
- `canvas-c3-r1-browser.mjs`：Agent 资产输出在 Canvas 故障后的刷新恢复、幂等重放、项目隔离通过。
- `canvas-c3-conflict-browser.mjs`：revision 冲突保留权威数据并提供重新加载通过。
- `canvas-c3-r2-browser.mjs`：A–H 场景通过，包括终态来源对象删除、运行中阻止删除、历史记录保留、Agent 输出恢复不复活来源对象、项目隔离，以及两个 Chrome 标签的真实 Web Locks 超时与重新获取。

### 关键截图

- C3-R2 删除和历史留存：`../phase-04.5-B06-01-R1-Canvas-C3-R2/01-deletion-history.png`
- 刷新后恢复：`../phase-04.5-B06-01-R1-Canvas-C3-R2/02-refresh.png`
- 真实双标签锁超时与恢复：`../phase-04.5-B06-01-R1-Canvas-C3-R2/03-lock-retry.png`

## 结果边界

- Canvas C1–C4 技术验收所覆盖场景通过；这不表示 P04.5 整体完成。
- Asset 页面 D1 尚未启动。
- `canvasSource` 快照的契约修订仍待正式审阅；旧 Task 缺少原始快照时继续显示缺失，不从现有对象推测历史内容。
- Notion 工程架构页和产品路线图未能同步：当前 Notion 工具端返回 `Unknown tool`，浏览器自动化初始化连续超时。没有将远端记录标记为已更新。
- 当前结果提供给用户验收；本报告不替代用户对产品行为的最终签收。

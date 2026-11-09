# D1 最终 Chrome 验收

日期：2026-11-09。使用独立临时 Chrome Profile；浏览器关闭后 Profile 清理。自动化服务调用发生在真实 Chrome 页面中，并使用真实浏览器 IndexedDB、Web Locks 与刷新生命周期；流程中的故障为明确标记的测试注入。

运行：`npm run test:browser:d1` 和 `npm run test:browser`。

## A–L 结果

| 场景 | 结果 | 证据 |
|---|---|---|
| A. Canvas → Agent → Asset | PASS | `npm run test:browser` 通过；真实 UI 创建 CanvasObject 关联任务，Mock Agent 生成正式 Asset / Version，检查 TaskRun 与来源 ID，刷新后关系保留。 |
| B. V1 → V2 → 恢复 V1 → V3 | PASS | Chrome 中经 AssetService 创建 V2 并恢复 V1；确认 V3 新 ID、父版本/恢复来源、素材快照正确，历史三版本保留。 |
| C. 元数据编辑与刷新恢复 | PASS | Chrome Service Graph 修改名称/描述；刷新后复读值一致，版本数仍为 3。Specification 编辑也由 UI 验证且不创建版本。 |
| D. 软删除与恢复 | PASS | Chrome Service Graph 将资产移入垃圾箱并恢复；Asset ID 不变。 |
| E. 永久删除 | PASS | Asset 页面 UI 二次确认删除；刷新后正式 Asset/Version 消失。 |
| F. Task、TaskRun、ReviewRecord、CanvasObject 历史保留 | PASS | Chrome 创建终态 Workflow / Review 及 CanvasObject Asset 引用；删除 Asset 后读取历史 Task、TaskRun、Review、CanvasObject，引用 ID 保留。 |
| G. 新业务引用拒绝已删除 Asset | PASS | 删除后 Agent 新任务提交旧 AssetVersion 被拒绝；新 Review 不能将已删除 Asset 设为目标。 |
| H. 共享 Material 保护 | PASS | UI 单项删除后，共享 Asset 引用的 pinned Material 仍可读取；最后引用删除后素材按清理收据删除。 |
| I. 活动操作保护 | PASS | Chrome 中 TaskRun 运行时拒绝删除；TaskRun 终结而 Workflow 仍运行时以状态不一致拒绝；独立自动化覆盖 running 与 awaiting_review Workflow 阻止删除，终态 Workflow 不阻止。 |
| J. 永久删除中断恢复 | PASS | 明确注入 `asset.permanent-delete.after-domain`；刷新 Chrome 后以原操作输入连接原 IndexedDB 并重放，Asset、Material 最终状态正确，无重复删除。 |
| K. 清空垃圾箱逐项失败 | PASS | Chrome 先制造一个 Workflow/TaskRun 状态不一致项和一个独立资产；清空结果为成功 1、失败 1；失败原因仍显示，失败项留在垃圾箱；终止 Workflow 后重试成功。 |
| L. SoulPact / Ashfall 隔离 | PASS | Chrome 切换 Ashfall 后仅显示 Ashfall 资产；SoulPact 内容不出现。现有 Agent/Canvas Chrome 回归也验证项目任务与画布隔离。 |

失败注入仅为测试控制点，不代表自然发生的磁盘故障。自动化事务边界矩阵逐个注入并检查原子回滚或恢复重放。

## 截图

- 待永久删除资产：[chrome-trash-before-purge.png](chrome-trash-before-purge.png)
- 删除完成：[chrome-trash-purge-complete.png](chrome-trash-purge-complete.png)
- 批量清理部分失败及原因：[chrome-trash-partial-failure.png](chrome-trash-partial-failure.png)
- 失败项恢复后完成：[chrome-trash-retry-complete.png](chrome-trash-retry-complete.png)
- Ashfall 项目隔离：[chrome-ashfall-isolation.png](chrome-ashfall-isolation.png)
- Agent/Canvas 截图位于 `docs/audits/phase-04.5-B06-01-R1-Canvas-C1/`。

## 限制

本轮未做真实用户操作；Mock Agent 是 Demo 执行器。Notion 两个目标页未远端更新，真实工具错误和待同步正文见 `notion-sync-pending.md`。

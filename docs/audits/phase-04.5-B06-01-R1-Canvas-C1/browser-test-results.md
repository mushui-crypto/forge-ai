# Chrome 验收记录

日期：2026-11-09

命令：`npm run test:browser`

结果：通过。脚本启动独立临时 Chrome Profile，并通过 Chrome DevTools Protocol 驱动真实 Chrome。1440 × 900 桌面视口。

## 通过步骤

1. 初始化 SoulPact 与 Ashfall 项目；Canvas 场景在 SoulPact 中执行。
2. 新建文本 CanvasObject，等待 CanvasService 分配正式 ID 并确认保存完成。
3. 从图层选择对象，打开 Agent 面板；创建关联任务并确认 TaskRun 为 `succeeded`。
4. 再次提交相同对象和指令，确认仍只有 1 个 Task、1 个 TaskRun 和 1 个输出 AssetVersion。
5. 刷新页面，确认正式任务 ID、运行状态及来源 CanvasObject 关系恢复。
6. 切换到 Ashfall，确认其 Canvas 没有 SoulPact 对象，也没有 SoulPact Canvas 任务；切回 SoulPact 后关联仍在。

## 截图

对象选中且任务入口可用：

![SoulPact Canvas 对象选中](./01-agent-object-selected.png)

任务完成并显示 TaskRun 与原对象来源：

![Canvas Agent 任务完成](./02-agent-task-created.png)

刷新后恢复同一任务及来源对象：

![刷新后任务关联恢复](./03-agent-task-restored-after-refresh.png)

Ashfall 项目隔离验证：

![Ashfall Canvas 项目隔离](./04-ashfall-project-isolated.png)

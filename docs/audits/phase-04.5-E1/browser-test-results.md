# E1 浏览器验收

使用脚本为每组测试创建独立临时 Chrome Profile、临时 Vite origin；结果为真实 Chrome UI 与 IndexedDB / Service 行为，不以模拟浏览器替代。

## E1 正式 Agent UI

`npm run test:browser:e1`：PASS。

- Agent UI 创建 Task，计划处于 awaiting_confirmation，TaskRun 尚未创建。
- 确认执行后 TaskRun succeeded，并关联一个正式 AssetVersion。
- Asset source 包含 Task / TaskRun；刷新恢复历史。
- 插入 running TaskRun 后刷新，原 Run 自动完成，Run 数量仍为 1。
- Ashfall 与 SoulPact 任务隔离。
- 双标签提交同一幂等命令只产生一个 Task。
- Creative 页面 Storage 监视器未观察到旧 Agent / execution Key 读写。

![Agent 工作台](agent-workspace-before-task.png)

![执行成功](agent-task-succeeded.png)

![刷新恢复](agent-task-restored-after-refresh.png)

![中断运行恢复](agent-task-resumed-after-refresh.png)

![Ashfall 隔离](agent-ashfall-isolated.png)

## Canvas Agent 回归

`npm run test:browser` 中的 Canvas C3-R1 Chrome 子流程：PASS。测试通过真实 Canvas 对象创建任务、注入 Canvas 持久化失败、刷新后向前恢复、幂等重放和项目隔离。E1 Agent 工作台与该 Canvas 路径分开执行。

## 其他回归

- `npm run test:browser:project`：PASS，项目初始化、创建、编辑、刷新、切换和冲突处理。
- `node scripts/canvas-c3-browser.mjs`：PASS，Chrome 重启后恢复正式 Canvas Document、MaterialRef 和 Agent Task；Canvas Mock 输出使用正式 TaskRun 和 CanvasObject source；撤销 / 重做及隔离通过。
- `scripts/canvas-c3-r2-browser.mjs`：PASS，资产删除/项目隔离/刷新/双标签 Web Lock。

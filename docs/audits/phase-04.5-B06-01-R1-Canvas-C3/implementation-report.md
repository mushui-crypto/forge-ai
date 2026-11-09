# Canvas C3 实施报告

状态：部分完成，待继续处理正式资产回显与关联；未标记 C3 或 Canvas 整体通过。

App 的 Canvas 入口不再将旧 Agent Task、旧资产数组和 Mock 回调传给 CanvasWorkspace。Canvas 内生成通过正式 AgentService、TaskRun 和 CanvasService 创建可追溯的 Mock 结果；保存图片通过 AssetService 创建或追加正式版本。项目进入 Canvas 时停用旧资产及 Agent 的加载/写入。撤销和重做进入正式保存队列；图层顺序、正式来源及额外内容字段得到保留；删除被正式任务或资产引用的对象会被拒绝。未删除任何旧文件：检查后现有 Repository 是正式实现，旧 Agent / Asset / Workflow 代码仍供其他页面使用。

修改：`src/App.tsx`、`src/agent/useAgentTasks.ts`、`src/app/providers/useCanvasController.ts`、`src/app/service-access/facades.ts`、`src/components/canvas/CanvasWorkspace.tsx`、`src/presentation/canvas-mapper.ts`、`src/services/canvas/canvas-service.ts`；新增 `scripts/canvas-c3.test.mjs`、`scripts/canvas-c3-browser.mjs`、`scripts/canvas-c3-conflict-browser.mjs`。`scripts/canvas-c2-r1-fault-browser.mjs` 增加页面加载等待，保留原断言。

未清除旧 Key、迁移数据或修改冻结契约。正式资产页仍使用旧业务数据，Canvas 保存的正式资产不会在那里显示；见 unresolved-issues.md。

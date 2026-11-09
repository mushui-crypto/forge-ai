# P04.5-B06-01-R1-Canvas-C1 实施报告

日期：2026-11-09

## 范围与结论

C1 的 Canvas → Agent 正式交互已接通并通过本轮自动化及真实 Chrome 验收。此结论仅针对 C1，不代表 Canvas 模块整体验收完成；未启动 Asset 页面接线。

## 失败原因

Canvas 正式保存或回读后，`CanvasWorkspace` 会收到新的 `canvas.objects` 数组。旧同步 Effect 每次都清空选中对象和 Undo / Redo 历史。新增对象的草稿 ID 也会在保存时替换成 `CanvasService` 分配的正式 ID；当列表同步与选中状态交错时，`selectedObject` 变为 `undefined`，Agent 操作面板显示“先选择一个画布对象”，创建任务按钮处于禁用状态。

另一个模型边界差异是：旧 Agent UI 按 `origin.objectId` 查找 Canvas 任务；正式 Task 以 `source.canvasDocumentId`、`source.canvasObjectId` 和 `latestRunId` 表达来源及运行状态。Canvas 之前没有从正式 Task / TaskRun 读取并显示这些记录。

## 实施内容

- 保存后保留有效选择；草稿对象获得正式 ID 时，把选择同步映射到该 ID。切换项目或 Document 时清除选择及 Undo / Redo 历史。
- Canvas 对象 DOM 暴露正式 ID，Canvas 与任务入口共用明确的数据边界。
- 新增 `canvasAgentTaskCommand`：把当前 Project、Document、CanvasObject 正式 ID、对象内容、素材引用和引用的 AssetVersion ID 映射为 Agent 命令。无 Asset 的对象使用空 AssetVersion 列表继续执行，不构造占位 Asset ID。
- Canvas 面板通过正式 `AgentService.submitIntent` 与 `executePlan` 创建 Task / TaskRun；读取当前项目内关联的 Task / TaskRun 状态，并在刷新后重新显示来源关系。
- 相同 CanvasObject、相同指令和相同对象上下文的重复提交返回既有 Task / Run，不创建新 Run 或新版本。
- Mock 执行异常会将 TaskRun 记为 `failed` 并返回安全错误；Canvas 对象不被修改或删除。
- Agent 输出使用现有 `AssetService` 保存为正式产物，记录 Task、TaskRun、Document、CanvasObject 来源；不覆盖 AssetVersion，也不自动改写原 CanvasObject。

## Canvas → Agent 数据流

```text
ProjectProvider.currentId
  → CanvasWorkspace 选中对象（CanvasObjectView）
  → canvasAgentTaskCommand
      ├─ Project ID
      ├─ CanvasDocument ID + 正式 CanvasObject ID
      ├─ 对象文字、图像/MaterialRef、位置、尺寸、样式与引用
      └─ 引用 AssetVersion ID（可为空）
  → AgentService.submitIntent
  → TaskService 创建 Task + Plan
  → AgentService.executePlan
  → TaskRunService 创建并完成 TaskRun（Mock）
  → AssetService 保存输出与来源关系
  → Canvas 按 Task.source 和 Task.latestRunId 显示结果
  → 刷新后从同一项目的 Service Graph 重新读取
```

任务的 `source.canvasDocumentId` / `source.canvasObjectId` 指向正式 Canvas 记录；执行上下文快照保留所选 AssetVersion。没有资产引用时，CanvasObject 仍可独立作为任务输入。

## 实际修改文件

- `src/components/canvas/CanvasWorkspace.tsx`：选择同步、正式保存状态、Agent 任务入口、任务状态显示。
- `src/app/providers/useCanvasController.ts`：正式 Canvas 和 Agent Service 调用、项目内历史关联、重复提交处理、失败状态回读。
- `src/presentation/canvas-agent-task.ts`：CanvasObject 到 Agent 命令的字段映射。
- `src/services/agent/agent-service.ts`：Mock Adapter 异常时将 TaskRun 置为失败。
- `src/app/bootstrap/runtime.ts`：为 Mock Runtime 自动化测试提供可注入 Adapter；默认运行时仍使用现有 Adapter。
- `scripts/p045-r1.test.mjs`：无 Asset、已有 AssetVersion 引用、失败保留 Canvas 的自动化用例。
- `scripts/agent-browser.mjs`：SoulPact Canvas 创建、重复提交、刷新恢复及 Ashfall 隔离的 Chrome 验收。

## 验收结果

- `npm test`：102 项通过，0 失败。
- `npm run typecheck`：通过。
- `npm run lint`：通过。
- `npm run build`：通过。
- `npm run test:browser`：真实 Chrome、独立临时配置通过。测试确认 SoulPact CanvasObject 能创建 TaskRun；重复提交后仍为 1 个 Task、1 个 Run、1 个 AssetVersion；刷新后任务来源恢复；切换 Ashfall 后没有显示 SoulPact 对象或任务；回到 SoulPact 后关联仍存在。

截图和逐步浏览器证据见 [browser-test-results.md](./browser-test-results.md)。

## Notion

已尝试搜索对应的 Notion 实施记录。Notion MCP 搜索调用返回 `Unknown tool`，本轮无法读取或更新 Notion。没有据此标记 Canvas 整体完成；本地验收记录与截图保存在本目录。

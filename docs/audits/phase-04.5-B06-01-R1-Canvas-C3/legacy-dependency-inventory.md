# 旧依赖与调用方盘点

| 项目 | 实际调用关系 | 处理 |
| --- | --- | --- |
| `forge-canvas-v1-*` | 产品 Canvas 没有读写调用；`src/app/dev-tools/legacy-reset.ts` 显式开发工具白名单，以及历史测试/审计脚本引用 | 保留开发清理入口与历史证据；生产不自动清理 |
| `src/infrastructure/repository/canvas-repository.ts` | `src/services/shared.ts` 的正式 CanvasService 数据访问，B03 测试也使用 | 保留，不能按文件名视为旧仓库 |
| `src/app/providers/useCanvasController.ts` | CanvasWorkspace 正式数据控制、UI 临时状态及保存队列 | 保留并修复保存顺序、历史操作和来源映射 |
| `CanvasWorkspace.tsx` 的旧任务/资产回调 | 之前从 App 接收 `useAgentTasks`、旧资产数组并操作旧业务状态 | 已从 Canvas 的调用链移除；保留画布布局和交互 |
| `src/agent/useAgentTasks.ts`、`src/assets/legacy-ui-store.ts`、旧 Workflow 模型 | Creative、Asset、Workflow 等页面仍有实际调用方 | 保留；Canvas 活跃时暂停旧 Agent 持久化和旧资产读取/写入 |
| `src/presentation/canvas-mapper.ts`、`canvas-agent-task.ts` | 新服务实体与 Canvas UI/Agent 的映射 | 保留；无旧 Canvas Key 回退。正式记录的历史 image 文本仍可能作为 Agent 上下文传递，不再作为画布素材展示 |
| `scripts/phase-02-04-audit.mjs` | 旧阶段审计引用旧 Canvas Key 和旧格式，不属于当前 Canvas 数据路径 | 保留历史脚本；本轮未将其作为新架构验收，不删除旧测试 |
| `src/phase03`、`src/phase04`、`src/execution` | 其他阶段 UI、演示、测试和数据仍使用 | 保留 |

搜索包括全 `src` 与脚本的旧 Key、Storage、Repository、Mock 和 `localStorage` / `indexedDB.open`；Canvas 页面与 Controller 没有直接访问旧 Canvas 存储或 IndexedDB。项目选择偏好由 ProjectProvider 使用独立 UI Key。

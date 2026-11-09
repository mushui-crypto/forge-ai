# C3-R2 实施报告

日期：2026-11-09。结论：核心业务规则、恢复路径及真实 Chrome 验证已实施。报告把实现结果、测试证据和契约待审事项分开列出。Asset 页面仍属于 D1；本轮未进入 C4 实施。

## 代码变更

- `src/infrastructure/repository/domain.ts`：现有执行上下文快照增加可选 `canvasSource`，保存完整 CanvasObject 与捕获时间。
- `src/services/task/task-service.ts`、`src/services/agent/agent-service.ts`：创建 Task 时按项目锁捕获正式对象快照；TaskRun 执行快照继承该快照。
- `src/infrastructure/repository/task-repository.ts`：拒绝修改已保存的 Task source / creation snapshot；已删除来源仅允许历史记录继续读取/更新；已有终态 Run 的历史 CanvasObject ArtifactRef 可保留；已删除来源不能启动新 Run。
- `src/services/canvas/canvas-service.ts`：活动关联任务（pending/running/awaiting_approval）阻止删除；任务均终结后允许删除。移除对象 ID 的实时 CanvasObject 引用，保留其他对象和 ArtifactSource 历史。Asset、Version、Task、Run、Material、Journal 不级联删除。
- `src/infrastructure/repository/canvas-repository.ts`、`src/infrastructure/repository/asset-repository.ts`：已删除对象的既有来源可作为不可变历史来源继续校验；新的无来源快照引用仍拒绝。
- `src/infrastructure/repository/material-reference-checks.ts`：任务快照素材参与可信引用检查，防止素材过早清理。
- `src/services/canvas/canvas-service.ts`、`src/services/recovery/operation-recovery-service.ts`、`src/app/providers/RecoveryProvider.tsx`、`src/components/canvas/CanvasWorkspace.tsx`：诊断“资产已提交但 TaskRun 未终结”；不擅自将 Run 改为 succeeded；终态失败/取消可由用户明确选择保留 Asset 并完成关联 Journal。
- `src/app/providers/useCanvasController.ts`：按原始用户意图识别重复任务，避免结果引用变化后重复生成。
- 新增 `scripts/canvas-c3-r2.test.mjs`、`scripts/canvas-c3-r2-browser.mjs`。

冻结契约文件未改写。现状缺少结构化 Canvas 来源快照，本轮实施的最小扩展记录在 `contract-gap-proposal.md`，待架构决策正式并入冻结文档。

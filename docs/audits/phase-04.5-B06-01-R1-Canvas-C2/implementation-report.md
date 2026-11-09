# Canvas C2 实施记录

状态：部分实现，待验收；不标记 Canvas 整体完成。

已依批准修订 08–12 契约。Canvas 通过 Facade / CanvasService.importMaterial 导入本地图片，在 Journal 和 MaterialStorage 暂存后关联 CanvasObject。新增现有正式资产素材选取、对象图片替换和恢复入口；保留 Canvas Agent 入口。记录文件名、字节摘要和可从内容确认的尺寸/格式。未知文件名为 null。

主要实现文件：`src/infrastructure/material/{material-storage.ts,image-metadata.ts,material-storage.type-contract.ts}`、`src/infrastructure/repository/operation-journal.ts`、`src/services/{shared.ts,canvas/canvas-service.ts,recovery/operation-recovery-service.ts,asset/asset-service.ts,agent/agent-service.ts}`、`src/app/{bootstrap/runtime.ts,service-access/facades.ts,providers/useCanvasController.ts}`、`src/presentation/{canvas-mapper.ts,canvas-agent-task.ts}`、`src/components/canvas/CanvasWorkspace.tsx`。测试：`scripts/canvas-c2.test.mjs`、`scripts/canvas-c2-browser.mjs`；既有 MaterialStorage 调用夹具补充 fileName:null。

仍有未覆盖验收项，见 unresolved-issues.md。本次未进行用户数据迁移，未启动 Asset 页面接线或 C3。

## C2-R1 恢复补充（2026-11-09）

新增 RecoveryProvider：当前项目后台分页恢复，项目切换重新检查；Canvas 展示状态与重试，成功且无未保存画布修改时重新读取。OperationRecoveryService.recoverPending 不再只处理首 50 项。新增脚本 `scripts/canvas-c2-r1.test.mjs`、`scripts/canvas-c2-r1-browser.mjs`、`scripts/canvas-c2-r1-fault-browser.mjs`。真实 Chrome 的自动恢复、失败重试、120 条分页、配额与 Guard 注入，以及 C1 浏览器回归均已运行，细节见本目录四份 R1 报告。

本阶段等待用户验收；Canvas 整体和旧业务层退役不在本轮完成声明内。

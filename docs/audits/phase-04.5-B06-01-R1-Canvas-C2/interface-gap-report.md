# P04.5-B06-01-R1-Canvas-C2 接口差异审查

日期：2026-11-09  
结论：**暂不进入 Canvas 素材接线实施**。冻结契约和现有服务接口有两项缺口，无法同时满足文件名持久化及刷新后的跨步骤故障恢复。按 C2 要求，本轮只报告差异，不修改冻结契约、业务代码、UI、localStorage 或 IndexedDB。

## 审查范围

已阅读：

- `AGENTS.md`
- `docs/architecture/cross-phase-integration/09-final-domain-contract.md`
- `docs/architecture/cross-phase-integration/10-service-interface-contract.md`
- `docs/architecture/cross-phase-integration/11-state-transition-rules.md`
- `docs/architecture/cross-phase-integration/12-cross-domain-relationships.md`
- `src/services/index.ts`
- `src/services/asset/asset-service.ts`
- `src/services/canvas/canvas-service.ts`
- `src/services/recovery/operation-recovery-service.ts`
- `src/infrastructure/material/material-storage.ts`
- `src/infrastructure/repository/material-reference-checks.ts`
- `src/infrastructure/repository/canvas-repository.ts`
- `src/app/service-access/facades.ts`
- `src/app/providers/useCanvasController.ts`
- `src/components/canvas/CanvasWorkspace.tsx`
- `docs/audits/phase-04.5-B06-01-R1-Canvas-C1/implementation-report.md`
- `docs/audits/phase-04.5-B06-01-R1-Canvas-C1/browser-test-results.md`

## 当前数据路径

```text
本地 Blob
  → AssetService.saveMaterial
  → MaterialStorage.save
      ├─ materials Blob
      ├─ material_metadata
      └─ MaterialStorage command receipt
  → CanvasService.apply
      ├─ ProjectCommandOperation Journal
      └─ CanvasRepository commit
```

`CanvasRepository` 会拒绝持久化 `blob:` / `data:` URL，并在提交前通过 `MaterialStorage.get` 校验引用项目与 SHA-256。Canvas 文档的 `content` 可以包含 `MaterialRef`，当前数据形状支持把正式引用保存在对象内容中。CanvasService 也有 `resolveMaterialReferences`，会从正式存储读取 Blob；C1 的 Canvas Controller/Workspace 尚未用该入口恢复图片。

Canvas 提交后的恢复入口是 `OperationRecoveryService → CanvasService.recoverOperation`，它只能恢复已经建立 Journal 的 `CanvasService.apply`。素材删除使用正式 `referenceCheck`，会检查 Canvas、Asset、Review 和未完成 Journal；删除 CanvasObject 本身不会删除素材。

## 阻断项

### 1. 文件名无法进入正式素材元数据

冻结的 `MaterialStorage.save` 输入只有 `bytes`、`mediaType`、`mock`；`MaterialMetadata` 没有文件名字段。当前实现写入 `actual: { width: null, height: null, format: null, sizeBytes }`，且没有接收或推导原始文件名的路径。因此 C2 要求的“记录文件名”无法通过现有正式接口持久化。

`ActualMetadata` 已为尺寸、格式和大小留出字段。可在 B02 MaterialStorage 内对可验证格式解析尺寸和格式；不能确认时保持 `null`，无需另造素材元数据机制。该工作本身不构成契约阻断。

**最小契约修订建议：**

- 在 `MaterialMetadata` 增加 `originalFileName: string | null`。
- 在 `MaterialStorage.save` / `AssetService.saveMaterial` 输入增加 `fileName: string | null`。
- 将文件名纳入保存命令 payload hash；未知时写 `null`，不得猜测。
- 明确既有 IndexedDB 记录缺少该字段时视为未知，不覆盖或重写原始记录。

### 2. 素材保存与 Canvas 引用之间没有可恢复的根操作

`MaterialStorage.save` 会在一个 IndexedDB 事务中提交 Blob、Metadata、ID 分配和自己的幂等命令收据，但不创建 `ProjectCommandOperation`。之后 CanvasService 才建立独立的 `CanvasService.apply` Journal。

若浏览器在素材保存成功、Canvas `apply` Journal 建立前刷新，正式素材会作为未引用的 temporary 记录留存，但系统没有一条操作记录能够指出：该素材原本要添加/替换哪个项目、Document 和 CanvasObject。`OperationRecoveryService` 无法从该素材收据恢复这项意图。若刷新发生在 Canvas Journal 建立后，则已有 `apply` 可以向前恢复。因而当前实现无法覆盖 C2 要求的完整保存中断及刷新恢复场景 G。

**最小契约修订建议：**

- 增加 Canvas 正式的素材导入/关联命令，并为整项导入建立单一持久化根操作及幂等键。
- 根 Journal 必须在素材和 Canvas 副作用前可恢复；文件 Blob 应暂存在现有 MaterialStorage/IndexedDB 中，并与根操作引用建立可恢复关系，不使用 Blob URL 或第二套存储。
- 扩展 `OperationRecoveryService` 为该根操作提供确定性向前恢复：重放素材保存后再提交 Canvas 引用，沿用稳定子操作幂等键。
- 明确根操作 Journal 与素材暂存记录的事务边界；只有同一 IndexedDB 事务内的写入可以声明原子，跨 Canvas Repository 的最终提交仍按 Journal 恢复，不宣称跨事务原子。

## 可复用能力与实施边界

- `AssetService.saveMaterial` 是正式写入口，内部调用 `MaterialStorage.save`；UI 不需要直接访问 Repository 或 IndexedDB。
- `MaterialStorage.get` 校验 SHA-256；`CanvasRepository.commit` 会再次读取正式素材并拒绝不完整/跨项目引用。
- `CanvasService.resolveMaterialReferences` 可用于刷新后恢复 Blob；UI 层需创建临时 Object URL，并在替换、项目切换和卸载时释放。
- 素材可以通过正式 AssetService 读取现有 AssetVersion 的 `MaterialRef`，多个 CanvasObject 可复用同一引用。
- 当前 CanvasWorkspace 的“添加项目资产”使用已有资产列表/预览字段，没有本地图片上传入口；其图片展示字段仍是 UI 字符串，不能作为正式素材持久化来源。
- C1 的 Agent 入口和 Task 状态接线保持原样。本轮没有改动它们，也没有重新运行 C1 浏览器回归。

## 本轮变更及验证

- 业务代码、冻结契约、UI、localStorage、IndexedDB 均未修改。
- 新增本审查报告。
- 未运行自动化测试、类型检查、Lint、生产构建或真实 Chrome：本轮未实施代码，且 C2 的刷新恢复验收依赖先补齐上述契约能力。
- 未更新 Notion：C2 尚未完成，按要求不提前写入实施结果或标记验收状态。

## 后续门槛

需要先批准并冻结上述两项最小契约修订，然后才能实施 C2。契约冻结后，实施应继续沿用现有 MaterialStorage、CanvasService、Repository、Write Guard 和 OperationRecoveryService；不能只用 `saveMaterial` 后接普通 `apply` 的页面级串联来声称已满足刷新恢复。

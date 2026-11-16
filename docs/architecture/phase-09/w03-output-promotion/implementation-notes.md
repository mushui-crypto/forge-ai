# W03 实现记录

基线 GitHub main `6184d9206ec207dba14a404c6ee6b6cee69be90b`（已合并 PR #25，合并后 CI 为 Success）。

## 开发前最小审查

| 问题 | 源码结论 |
| --- | --- |
| 正式 Text Output 身份 | 已提交 slot 有稳定 Output ID、Batch、Run、NodeRun、Attempt、端口、索引与内容摘要。 |
| Text Material | 源内容为成功 Attempt 中已提交的内联 UTF-8 文本。首次手动 Promotion 才创建 Material 及固定版本引用。 |
| API 和版本 | 项目作用域的 Output Promotion POST 已能从指定 slot 创建真实 Asset 与不可变 AssetVersion，使用数据库事务、锁、摘要和收据处理同键重放。 |
| 原画布资产入口 | 编辑对象的“保存资产”使用画布图层内容。项目 Workflow 页已有正式 Output 的 Promotion。Canvas Run 历史能读正式正文，需要接入该 Promotion 路径。 |
| 资产读回 | 现有资产管理具备版本选择及关联素材预览。需要从私有草稿进入同一资产页，并传递返回的固定版本 ID。 |

## 实际调用链

1. [CanvasTextOutputs](../../../../src/components/canvas/CanvasTextOutputs.tsx) 按所选 Run 读取成功生成 NodeRun 的正式 slot，再 GET 内容。显示类型、完成时间和 Fixture 来源。当前 Run 成功且具有写权限时开放手动操作。
2. [CanvasTextPromotion](../../../../src/server-mode/CanvasTextPromotion.tsx) 固定用户实际打开的 Project / Run / Output，呈现来源、名称及目标。使用[现有恢复记录](../../../../src/server-mode/promotion-intent.ts)保留同一用户和路由下的命令键。回应带真实 Asset 与 Version 身份后确认保存。
3. [POST Promotion](../../../../server/src/api/business-router.ts) 使用现有登录、会话、项目权限和 CSRF。调用 [promoteOutput](../../../../server/src/modules/workflow-runtime/promotion.ts) 在事务内核对精确的 slot 与成功 Attempt，验证已提交文本端口及摘要。沿用 Material、Asset / AssetVersion、来源引用和幂等收据。正文读取和 Promotion 共用[内联 Text 校验](../../../../server/src/modules/workflow-runtime/outputs.ts)。
4. [资产管理](../../../../src/server-mode/ServerModeWorkspace.tsx) 继续使用现有列表、资产详情和关联文件视图，“查看资产”带精确 Version ID。私有草稿按已授权作用域显示草稿资产，可返回原画布。文本预览使用该版本的内联 Material 快照，[版本关联读取](../../../../server/src/modules/storage/service.ts)可在没有对象存储的环境中工作。

工作区接线涉及 `DirectCanvas.tsx`、`CanvasExecutionPanel.tsx`、`canvas-execution.css` 和执行读取类型。新增专项 [w03-output-promotion.test.mjs](../../../../scripts/w03-output-promotion.test.mjs)。完整文件清单见 PR。数据库 schema、AssetVersion 不可变约束与 Image Promotion 链路保持原有行为。后续范围见[已知限制](known-limitations.md)。

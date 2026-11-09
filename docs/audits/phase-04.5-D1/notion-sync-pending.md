# D1 Notion 待同步内容

状态：本地已准备，Notion Fetch/Search 工具端不可用（`Unknown tool`），未执行远端更新。

## 目标页：FORGE AI｜GitHub 工程架构与 Codex 执行规范

Notion page ID：`410ac904-6c55-814a-8c55-d261dbfa0485`

### P04.5-D1 最终验收（2026-11-09）

状态：D1 实施与 A–L 最终验收通过；Notion 本页和路线图同步待工具恢复后补写。E1 未启动。

- Asset 页面通过正式 Service Graph 管理列表、筛选、详情、元数据/规范、AssetVersion、Material、来源、垃圾箱和恢复。
- AssetVersion 不可变；恢复历史版本追加新版本。普通元数据或 Specification 修改不创建版本。
- 永久删除限定于垃圾箱资产。Asset 与版本同 Repository 事务删除，写幂等收据；Task、TaskRun、ReviewRecord、CanvasObject 和历史来源快照保留。
- Workflow 活动保护使用正式 WorkflowExecution 和父 TaskRun 记录。运行/等待审核阻止删除；状态不一致按 `RECOVERY_REQUIRED` 拒绝；终态历史不阻止删除。
- pinned Material 通过全局引用检查；Blob、Metadata、PinReceipt 在同事务删除。共享素材保留。
- 跨 Repository 以操作 Journal、稳定子操作 ID、幂等收据和 OperationRecoveryService 向前恢复，不宣称跨事务原子。
- 垃圾箱批量清理逐项继续；保留失败项和失败原因。
- 页面任务持续应用 `impeccable` 设计 skill 做有证据的小幅体验复核；保留 Industrial Creative 已验收视觉，不将 skill 应用等同于重做界面。已写入仓库 AGENTS.md。
- 验收：150/150 自动化通过；Typecheck、Lint、Build 通过；最大 JS chunk 486.36 kB；真实独立 Chrome A–L PASS；Agent / Canvas Chrome 回归 PASS。
- 不足：Notion 页面内容尚未远端写入，错误为 Notion MCP `Unknown tool`。本地证据位于 `docs/audits/phase-04.5-D1/`。

## 目标页：FORGE AI 产品版本路线图

Notion page ID：`411ac904-6c55-812a-a3c6-cdbab9339cdb`

### P04.5-D1 Asset Management

状态：工程实施及最终验收完成，等待用户验收；Notion 远端更新受工具错误阻断。E1 保持未启动。

完成：
- 正式 Asset 页面与 Service Graph 接线。
- Asset 元数据、Specification、不可变版本、恢复、素材和来源追溯。
- 软删除、垃圾箱恢复、单项永久删除和逐项清空。
- 历史引用解耦、活动 Task/Workflow/Review/Journal 保护。
- pinned Material 全局引用保护和删除中断恢复。
- D1 Chrome A–L：全部 PASS。
- 回归：150/150 自动化；Typecheck/Lint/Build；Agent/Canvas Chrome；Bundle 最大 486.36 kB。

当前工程限制：Notion MCP Fetch/Search 返回 `Unknown tool`，故路线图本轮未远端更新。D1 不扩展真实 AI API、商业化、社区或后续 E1。

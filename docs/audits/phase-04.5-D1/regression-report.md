# D1 最终回归报告

日期：2026-11-09

## 自动化与工程检查

- `npm test`：150 / 150 通过，0 失败，0 跳过。
- `npm run test`：通过。
- `npm run typecheck`：通过。
- `npm run lint`：通过。
- `npm run build`：通过；最大 JS chunk 486.36 kB，低于 500 kB 告警阈值。

新增永久删除专项测试覆盖：活动、待审核、终态 Workflow；Workflow 与 TaskRun 状态损坏/不一致的保守拒绝；根 Journal、Asset/Version 删除、素材事务、PinReceipt 和最终 Journal 的每个真实事务边界；原子中断与重复恢复。

## Chrome

- `npm run test:browser:d1`：PASS，A–L 结果及截图见 `browser-test-results.md`。
- `npm run test:browser`：PASS，原 Agent / Canvas 页面真实浏览器回归，包括 CanvasObject 关联任务、正式 TaskRun、Asset 输出、刷新恢复、重复提交和项目隔离。

## 本轮 UI 修复

批量永久删除后页面调用 `load()` 会清空错误状态，导致失败项原因消失。现在先刷新列表，再重新显示聚合失败原因；失败资产仍留在垃圾箱。Chrome 验收确认提示保留，符合逐项失败后继续与可诊断要求。视觉结构沿用现有设计。

## 数据安全回归

- 删除只处理被操作的 Project；Workflow 校验按同项目执行，其他项目记录不错误阻断当前项目。
- 活动 TaskRun、Workflow、待处理 Review、相关未完成 Journal 和损坏记录拒绝删除。
- 不会级联删除 CanvasObject、Task、TaskRun 或 ReviewRecord；历史 ID 与不可变快照保留。
- Material 在写事务中再次做全局引用检查；共享引用存在时保留，且 Blob、Metadata、PinReceipt 与清理回执同事务提交。
- 写入通过 Web Lock、Write Guard 和正式 Service / Repository；跨 Repository 步骤通过 Journal 恢复，不宣称跨事务原子。

## Notion

Notion Fetch / Search 底层返回 `Unknown tool`；没有远端写入。同步正文已保存在本目录 `notion-sync-pending.md`。

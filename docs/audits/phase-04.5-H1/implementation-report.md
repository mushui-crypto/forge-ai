# H1 Export 最终实施报告

状态：H1 实施与技术验收完成，等待用户产品验收。未启动 I1，未调用 Notion。

正式链路：ExportWorkspace → Facade.exports → ExportService → ExportRepository → 同库 IndexedDB v4。版本来源固定、项目隔离、Journal / Receipt / revision / Web Lock / Guard 与现有架构共用。原素材与 ZIP + manifest 生成真实文件，按 SHA-256 验证，下载不声称浏览器落盘成功。

交付包括列表/详情、正式版本选择、生成状态、下载、错误诊断、刷新自动恢复与人工刷新恢复。旧 Export Hook、模拟检查和文字记录入口退役。素材共享、同名冲突、来源历史、垃圾箱拒绝和资产删除保护均经正式模型处理。

## 主要修改文件

- src/infrastructure/database/database.ts：保留旧 store 的 v4 增量 schema。
- src/infrastructure/identity/id-types.ts、repository/domain.ts、contract.ts、shared.ts、operation-journal.ts：正式 Export 类型、ID、收据目标和项目校验。
- src/infrastructure/repository/export-repository.ts：正式聚合/文件/收据提交、来源不可变、状态机和 revision。
- src/infrastructure/repository/material-reference-checks.ts、asset-repository.ts、material/material-storage.ts：未完成导出素材与资产保护。
- src/services/export/export-service.ts、file-builder.ts：根操作、生成、原文件/ZIP、摘要及恢复。
- src/services/index.ts、shared.ts、recovery/operation-recovery-service.ts、src/app/service-access/facades.ts：Service Graph、恢复分发与 Facade。
- src/export/ExportWorkspace.tsx、export.css、src/App.tsx：正式页面及旧路径移除。
- 删除 src/agent/useAgentTasks.ts；保留仍被历史测试工具使用的旧纯模块。
- scripts/h1-export.test.mjs、h1-export-browser.mjs、h1-browser-scenarios.mjs、package.json：自动化与真实 Chrome。
- scripts/f1-workflow-browser.mjs：修复刷新后过早点击的真实测试时序问题。

## 验证

npm test、npm run test：167/167，0 failed/skipped。Typecheck/Lint/Production Build 通过。主 JS 430.85 kB。H1 Chrome A–P 通过，D1/E1/F1/G1 Chrome 通过。首次 F1 失败、定位和修复见 regression-report.md。

## 数据边界

未清空、重置或迁移现有正式数据。测试全在独立 Profile/隔离数据库；schema 升级保留 15 个旧 Store。文件/ready/收据在同一事务提交，跨域步骤采用向前恢复，不声称跨 Repository 原子。

# Export 旧业务层退役

已移除无消费者 src/agent/useAgentTasks.ts。App 删除旧 Export 检查/engine 状态、文本导出命令、旧执行构建列表、旧 Hook 错误提示和旧导出记录弹窗；正式 Export 路由懒加载 ExportWorkspace。

Export 页面与 src/export 全部查询/命令经过 Facade；没有 localStorage / Repository / IndexedDB 业务访问。旧 demo Asset store 的读取/写入效果显式排除 export 页面。Chrome 监视旧 execution/demo/agent Key 零读写。

src/execution 旧纯函数和 Storage 模块没有产品页面消费者，但现有 execution-domain.test.mjs、workflow-model.test.mjs、phase-02-04-audit.mjs、export-agent-native-figma.mjs 等历史测试/原型工具仍引用，因此保留，未删除测试或伪造其回归结果。历史 Phase 02–04 审计/旧 Figma 夹具不是 H1 正式验收入口。完整扫描见 legacy-consumer-scan.txt。

assets/legacy-ui-store.ts 仍被 App 的 Dashboard/Community 阶段外展示共用，已修正文档注释，不删除其他页面功能。历史 exports 字段作为共享旧包原字段保留；Export 产品已无消费者或写入命令。开发 reset 面板中旧 Key 名单仅用于已有显式开发工具，H1 未调用清理。

没有迁移旧假数据、删除旧 Key 或 localStorage.clear；没有正式 Export 新旧双写。Review 使用正式 Service，不依赖旧模块。

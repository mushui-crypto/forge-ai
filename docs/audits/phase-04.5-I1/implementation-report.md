# I1 最终实施与验证报告

2026-11-09。I1 技术验收完成，等待用户验收。当前生产流程运行于本地 Mock Runtime，不能称为真实 AI 生产；真实的是正式 Service、浏览器数据、状态记录和生成下载文件。

## 新增验证

scripts/i1-production-browser.mjs 在独立临时 Chrome Profile 中执行 scripts/i1-production-scenarios.mjs；正式创建 SoulPact 与 Ashfall，再完成简单/复杂两条链路、审核三分支、显式步骤推进、依赖拒绝、失败新 Run 重试、审核域提交后刷新恢复、导出与下载、历史来源删除、项目隔离、事务中断及故障矩阵。复用 H1 的浏览器故障函数，实际运行在同一 I1 测试 Profile，不只引用旧报告。

既有 D1–H1、Canvas→Agent 浏览器脚本本轮重新执行，作为 UI 和模块边界回归。未改变 Workflow 可选语义。

## 发现与最小修复

1. src/services/asset/asset-service.ts：独立 TaskRun 审批输出原来写入 workflowExecutionId:undefined，触发严格 JSON 持久化拒绝。现按是否存在 Workflow 使用 task / workflow 来源，并仅在实际存在时写入 Workflow ID。没有新增领域字段、状态或架构规则。新自动化用例验证独立审批成功、来源、重复决策不增版本和原版本不变。
2. src/App.tsx：Agent / Workflow 页面外壳原来仍可能加载 Dashboard 共用旧展示数据。现将 creative / workflow 加入旧数据读写排除范围。Dashboard、Community 与历史工具保留。
3. 测试脚本：G1/H1/I1 截图前激活真实目标标签，键盘检查前明确激活并清除旧焦点；Canvas 回归改为等待持久任务完成状态，而不是 3.5 秒后会消失的 toast。断言不放宽、不删除场景。

## 修改范围

业务仅上述两个文件的集成缺陷修复。新增 I1 两个 Chrome 脚本和 package.json 的 test:browser:i1；scripts/p045-b04-services.test.mjs 增加独立审批回归。scripts/g1-review-browser.mjs、h1-export-browser.mjs、canvas-c3-r1-browser.mjs 为浏览器可靠性修订。本目录新增全部要求报告、正式测试 ID JSON 和截图。未重写已验收模块，未改变契约、schema 或用户数据。

## 验收

npm test 与 npm run test：168/168，0 failed/skipped；Typecheck、Lint、Build PASS，主 JS 430.96 kB。I1、D1、E1、F1、G1、H1、Canvas→Agent 真实 Chrome 全部通过。首次浏览器问题及处理见 regression-report.md。

无 Provider、后台 Worker、云端/引擎构建或商业化扩展，无 Notion 调用。停止于 I1，未启动 I2。

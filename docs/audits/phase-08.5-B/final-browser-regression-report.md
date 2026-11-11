# P08.5-B Final Browser Regression

## 结论

本轮使用独立临时 Chrome Profile 和真实 Chrome 156.0.8078.80（macOS，2026-11-10；Node.js 22.23.2、npm 10.9.8）。测试分别启动本地 Vite、独立 API 和独立 IndexedDB Profile；不连接生产数据库、不读取或改写个人 Chrome Profile。只修改浏览器测试脚本和审计文档，没有修改业务代码或数据库迁移。

**本轮补齐的三个专项场景全部通过（3/3）：Asset Lifecycle、Export UI 和 Canvas Agent。** 合并本轮最新证据的 13 个浏览器子套件中 11 项通过、2 项未通过（84.6%）。未通过项是旧 H1 Schema Upgrade fixture 的 `STORAGE_UNAVAILABLE`（发生在进入导出页面之前，P08.5-A 已记录）和 P045-B04 的既有 Canvas `REVISION_CONFLICT`；它们不抵消本轮独立 Chrome Export UI 场景的通过结果。PostgreSQL Repository 仍未接入前端 Service Graph。

## P08.5-A API

独立 Chrome → 独立 Vite Proxy → 独立 Node API 浏览器检查通过：API 独立启动、`GET /api/v1/health`、`GET /api/v1/system/info`、API Client、统一 404 envelope/requestId、允许来源读取、非白名单来源被浏览器 CORS 拒绝、1024-byte 测试限制返回 413、停止 API 后错误提示、重启后恢复。API 停止时，Vite 返回非 JSON 500；API Client 安全地归一为 `INVALID_RESPONSE` / “The API returned an invalid response.”，没有向页面暴露代理堆栈或凭据。它提示请求不可用，但错误类别未精确说明连接中断，记录为已有 P08.5-A UX 缺口；本轮无 P08.5-B 代码回归依据，不在本阶段修复。

第二次运行原有 P08.5-A 脚本通过；首次运行因动态模块加载临时失败。扩展诊断时修正了测试等待条件（等待页面进入目标 origin），之后 API 停止/恢复、CORS 和请求上限浏览器检查通过。控制台异常 0；独立实例网络日志见 `browser-evidence/browser-network-log.json`，页面与恢复截图见 `browser-evidence/`。

## 浏览器套件结果

| 检查 | 本轮结果 | 说明 |
|---|---|---|
| P08.5-A API / Proxy / Client | 通过 | 独立 API 与 Chrome；包含 CORS、413、停止/恢复 |
| E1 Agent UI | 通过 | Mock 计划、TaskRun、产物来源、刷新、项目隔离、双标签幂等 |
| Canvas → Agent 组合路径 | 通过 | 对齐当前 Canvas 控件；验证 Mock TaskRun、Task/Run 来源对象、刷新恢复及项目隔离 |
| D1 Asset UI | 通过 | 对齐当前资产详情与“保存规范”控件；独立 Chrome Asset Lifecycle A–L 矩阵通过 |
| F1 Workflow | 通过 | Definition、依赖执行、审核等待/决定、恢复、刷新、隔离、并发冲突 |
| G1 Review | 通过 | 列表/详情/决定、TaskRun/Workflow/AssetVersion、刷新、隔离 |
| H1 Export Schema Upgrade fixture | 未通过 | 旧 fixture 在 v3→v4 导出创建阶段返回 `STORAGE_UNAVAILABLE`，没有进入 Export UI；P08.5-A clean-main 已复现 |
| Project UI | 通过 | 初始化、创建、编辑、刷新、切换和存储冲突 |
| I1 两项目生产流程 | 通过 | Local Mock 跨域流程、不可变版本、导出快照及项目隔离 |
| P045-B03 IndexedDB | 通过 | v2→v3、双标签锁、刷新、Journal 材料引用、失锁及 blocked upgrade |
| P045-B04 Canvas | 未通过 | `REVISION_CONFLICT`；P08.5-A clean-main 已复现 |
| 浏览器关闭/重启 | 通过 | 独立 Profile 中测试项目在完整 Chrome 进程退出并以相同 Profile 重启后仍可读取 |
| P08.5-B focused Export UI | 通过 | `node scripts/p085b-export-browser.mjs`：首次初始化、原文件/ZIP+manifest 下载、manifest 来源和刷新历史快照 |

H1 Schema Upgrade fixture 和 P045-B04 继续按既有基线问题跟踪。D1 与 Canvas Agent 的旧定位器问题已通过将测试选择器对齐当前 UI 修复，没有恢复旧控件。

## Agent 与模型调用边界

Agent 页面在 Mock 模式运行；计划确认、TaskRun 成功、正式 AssetVersion 来源、刷新恢复和项目隔离通过。Workflow、Review 等待及审批恢复由 F1/G1/I1 浏览器用例覆盖。Mock 模式不发起 TokenBox 请求，也不产生可作为真实供应商调用证据的 `ModelInvocation`；本轮不为验证而发起付费 Live 请求，因此 Live TokenBox、生产 Usage 记录和真正的模型 Invocation UI 未验收。PostgreSQL Repository 未连到当前前端 Service Graph，不能用 Local Mock 浏览器结果代替云端持久化验证。

## 工程检查

本轮只改浏览器测试脚本和审计材料，没有改业务代码或迁移。按范围执行 D1、Export UI、Canvas Agent 三项关联 Chrome 测试以及 `git diff --check`，均通过。Final Closure 已有工程结果保持不变：`npm test` 三轮各 184/184，`typecheck`、`lint`、`build`、真实 PostgreSQL 集成测试通过；本轮未重复完整工程门禁。

## 证据

浏览器版本、浏览器网络事件和控制台异常摘要：[`browser-network-log.json`](./browser-evidence/browser-network-log.json)；Export 请求、下载和 manifest 检查：[`export-browser-network-log.json`](./browser-evidence/export-browser-network-log.json)。Asset、Canvas Agent、Export、Workflow、Review 及 Local Mode 重启截图存放于同目录。

## 验收边界

未发现由 P08.5-B 新增 PostgreSQL Repository 引起的 Local Mode 回归。此结论不等同于 D1/H1/B04 等历史基线失败已解决，也不表示 Agent Live/TokenBox、PG 接入前端或云端写入已经验收。P08.5-C 未启动。

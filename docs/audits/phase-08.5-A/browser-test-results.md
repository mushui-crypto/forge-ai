# Browser Test Results

执行日期：2026-11-10。P08.5-A API 浏览器测试使用独立 API-only 进程、Vite proxy 与真实 Chrome。其余回归来自仓库现有 Chrome 脚本。

| 检查 | 结果 | 证据 |
|---|---|---|
| P08.5-A 浏览器 API Client → Vite proxy → backend | 通过 | `npm run test:browser:p085-a`；health envelope 与 404 `ApiClientError` 正常 |
| API-only npm script 启动 | 通过 | `npm run start:api` smoke；health/info、TokenBox status、无静态根页符合边界 |
| D1 Asset browser | 未通过；干净 main 快照同样失败 | 等待文案 `保存规范（不创建新版本）` 超时；在 `2d5a337` 的临时 clean snapshot 重跑相同失败 |
| E1 Agent browser / Mock Runtime | 通过 | 提交/确认/运行、资产来源、刷新恢复、项目隔离、双标签幂等通过 |
| F1 Workflow browser | 通过 | 定义 CRUD、依赖执行、审批/修改/拒绝、重试、刷新与隔离通过 |
| G1 Review browser | 通过 | 审核列表/决策、AssetVersion、Workflow/TaskRun、刷新与项目隔离通过 |
| H1 Export browser | 未通过；干净 main 快照同样失败 | 初始化时 IndexedDB 返回 `STORAGE_UNAVAILABLE`；在 `2d5a337` 的临时 clean snapshot 重跑同样错误 |
| I1 Production browser | 通过 | 双项目链路、分支、版本不可变性、固定导出快照和项目隔离通过 |
| P045-B03 browser | 通过 | v2→v3 迁移、双标签锁/幂等、刷新读取、pin/引用清理、失锁拒绝、blocked upgrade 通过 |
| P045-B04 browser | 未通过；干净 main 快照同样失败 | 流程期待 Canvas revision 时收到 `REVISION_CONFLICT`；在 `2d5a337` 的临时 clean snapshot 同样失败 |
| Phase 02–04 historical audit（补充） | 10 通过 / 8 失败 | 主工作区脚本报告旧 Canvas/Workflow/Agent UI 期望失败；此补充脚本未在 clean baseline 重跑，不能归因本次改动 |

以上基线复跑从 GitHub main commit `2d5a337f012e336a0315b159d7f43be9bdd52d85` 以临时归档执行，运行后临时目录自动清理。浏览器测试生成的项目内截图和审计快照已恢复，不留测试产物改动。

## 自动化质量检查

- `npm test` 第一次：182 passed, 0 failed。
- `npm run typecheck`：通过。
- `npm run lint`：通过（包括新增 `server/src`）。
- `npm run build`：通过，Vite production bundle 构建完成。
- `npm test` 第二次：182 passed, 0 failed。
- `node --experimental-strip-types --test scripts/p085-a-api.test.mjs`：6 passed，覆盖配置、health/info、统一错误、CORS/preflight、body 上限、日志脱敏、client timeout/abort。

**验收判断**：新增 API/前端 Client 验收通过，E1/F1/G1/I1/P045-B03 回归通过。要求中的 D1、H1 未全部通过，但失败可在 clean main 复现；P045-B04 也是 clean main 可复现失败。需由产品负责人决定是否把这些既有基线问题单独立项处理。

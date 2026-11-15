# C02-04A 非媒体资产化实施与验收记录

日期：2026-11-13

## 风险分级门禁

P09 采用 L1/L2/L3 三级验收。局部实现使用 L1，阶段完成使用 L2，真实 Provider、付费生成、媒体处理和生产持久化使用 L3。两轮同指纹完整回归不再作为局部变更或阶段开发的统一前置条件；媒体安全要求仍只在媒体与生产范围内保持原门槛。

## C02-04A 开发前核对

- 非媒体 Output 持久化与读取：已有 D1 PG/HTTP/恢复证据。
- DP-06 Simulation 来源继承：已有专项证据，当前实现继续保留 `simulation`。
- 事务、幂等、权限、引用保护：复用现有 tx-bound service、PG client、journal/receipt、项目授权和不可变版本约束。
- Chrome：已有最新脚本连续两轮通过证据。
- 脚本差异：本轮未修改既有业务断言脚本。
- TR-01～05：边界见下表并已落地到 Text promotion。
- GD-02：只增加 C02-04 promotion receipt 的实施语义；不修改 Graph Contract、Canvas Document v2、SQL019 或既有 MaterialRef/AssetVersion 必填字段。
- R3：未知结果不自动重放，媒体路径仍关闭，未开放真实 Provider。

## TR-01～05 落实

| 决策 | 落实 |
|---|---|
| TR-01 | 使用现有 `withTransaction`、tx-bound `ServerModeService`、PG Client 和 command receipt。 |
| TR-02 | Promotion 使用 Output ID + 固定 Text slot 身份；同一 Idempotency-Key 由 advisory lock 与 receipt 串行化，重复请求返回原结果。 |
| TR-03 | Simulation 继承到 Material `mock`、AssetVersion source 和 promotion 返回值，不能伪装成真实生成。 |
| TR-04 | 首版只接受 `text@1`，写入 UTF-8 `text/plain` Material；JSON/Boolean 不可 promotion。 |
| TR-05 | 只读取已提交且 succeeded 的 slot；失败/取消 Run 中可访问的已提交 Text 仍可显式另存，原 Run 不变，不自动保存候选。 |

## 实际实现范围

- `POST /api/v1/projects/:projectId/workflows/executions/:executionId/outputs/:outputId/promote`
- 服务端校验项目权限、Output 所属项目、成功 Attempt、Text 类型、Output 身份和幂等输入。
- 同事务创建真实 UTF-8 Material、Asset、Specification、不可变 AssetVersion、Material association、来源引用和 promotion receipt。
- 来源保留 Workflow Execution、NodeRun、Attempt、port/item 以及 Simulation 标记。
- Server Mode Workflow 页面显示已提交 Text Output，支持输入名称并显式“另存为资产”；重复操作可安全重放，失败显示现有错误反馈。
- Canvas 仍通过既有 Canvas PATCH/reference contract 关联 AssetVersion；未引入第二套 Canvas 数据结构或自动资产化。

## 新增或修改文件

- `server/src/modules/workflow-runtime/promotion.ts`
- `server/src/api/business-router.ts`
- `server/src/modules/server-mode/service.ts`
- `src/server-mode/ServerModeWorkspace.tsx`
- `src/server-mode/server-mode.css`

## L1 验证

- `npm run typecheck`：通过。
- `npm run lint`：通过。
- `npm run build`：通过。
- `npm run test:p09-c02-03`：28/28 通过。
- `node --experimental-strip-types --test scripts/p09-d1-output.test.mjs scripts/p09-d1-nonmedia.test.mjs`：45 通过、0 失败、2 Media Skipped；媒体未宣称通过。

## L2 阶段验收

C02-04A 阶段所需的非媒体回归证据已满足：D1 非媒体 43/43、DP-06 22/22、D1 fixes 17/17、PostgreSQL 278/278、全量单测 576 Passed/0 Failed/2 Media Skipped、Chrome 最新脚本连续两轮通过、Typecheck/Lint/Build 通过。本轮局部实现追加专项通过，未重复无风险收益的两轮完整回归。

## 剩余阻断与风险

- C02-04B 继续被媒体安全证据阻断；本轮未触发媒体处理、真实 AI Provider、付费模型或生产发布。
- Promotion 依赖现有 Workflow Output ledger；未提交、未知结果、无权限和跨项目 Output 均拒绝。
- Canvas 关联沿用现有引用保护，尚未增加独立的资产编辑器或自动关联流程。

## 下一阶段建议

继续保持 C02-04B 媒体隔离；针对 Text promotion 做真实浏览器专项和故障注入专项后，再评估是否进入更广的非媒体类型范围。不要将本轮 L2 例外推广到媒体或生产发布。

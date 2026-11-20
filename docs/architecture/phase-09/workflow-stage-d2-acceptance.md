# FORGE AI｜Workflow 阶段 D2 开发与验收报告

2026-11-20 · 方案 B · 分支 `codex/workflow-detail-and-resolution` · HEAD `6975196`

## D2-01 · Input 内容变化

**已实现。** 以当前采用的 Output 结果对应的 Run 快照为基准，读取当前画布固定 Definition 上实际消费的输入。输入保存在原有节点参数或画布来源中，提示由服务端读时计算。

- Text 比较已持久化文本。多值提示词按现有适配器规则比较，忽略各项首尾空白。未提交的编辑、同内容重复保存、仅改名称或位置均不会触发提示。修改、清空和替换已有文本会触发，恢复到执行时的内容会清除提示。
- 固定 Image 比较已冻结的 `assetId/versionId`。换用明确的新版本会触发，资产 head 前移但引用仍固定时保持原状态。没有新增媒体版本逻辑。保留同一固定版本的资产可用性变化仍由执行校验处理。
- 画布来源通过原有 `workflowInput` 关系读取已消费端口，比较文本内容或已验证素材标识及摘要。仅移动图层、改变缩放或修改未消费的其他端口不触发。失效或清空的已消费来源以更新状态呈现。

[冻结输入与比较](../../../server/src/modules/workflow-runtime/canvas-output-inputs.ts) · [画布来源读取](../../../server/src/modules/workflow-runtime/canvas-inputs.ts) · [定向单测](../../../scripts/workflow-output-sources-updated.test.mjs)

## D2-02/03 · 下游定位与提示

**已实现。** 比较快照中实际消费的 Data 边 ID、逻辑节点、端口和当前值。提示作用于这份快照的消费者。同一个 Input 供多个 Output 使用时，各消费者按自己的当前结果计算。对同一端口的多个已消费输入，保留传入顺序的比较。

- A 修改后，直接消费 A 的 B 会提示。D 如果只消费 B 的某个已提交结果，会继续使用该 Slot。只有 B 采用不同结果，或 D 自己实际消费的其他来源发生变化，D 才提示。
- 删除或断开已消费的边，保留原结果并显示更新提示。删除无关节点、断开未消费的边或移动图层不影响其他节点。阶段 B 已有的上游 Output 新选择和连接变化判定继续有效。
- 画布沿用现有状态区与 Industrial Creative 样式，显示「上游输入已更新。当前结果已保留。」状态与执行失败分别呈现。保存后重新读取服务端状态。刷新和重开会按当前绑定与结果快照重新计算。

[状态投影](../../../server/src/modules/workflow-runtime/canvas-output-authoring.ts) · [画布状态读取](../../../src/server-mode/useProjectWorkflowNodes.ts) · [Output 卡片](../../../src/components/canvas/CanvasManagedOutput.tsx)

## D2-04/05 · 手动执行与 B/D 兼容

**已实现并通过 API/PostgreSQL 定向测试。** 用户点击现有「重新执行」后，仍由原执行入口按当前 Canvas revision 冻结持久化文本与有效上游 Slot，通过现有 Scheduler 执行。保存、读取状态和恢复原文不入队。已有幂等提交防止重复派发。

- 成功追加不可变版本，按现有结果选择规则默认采用新结果，状态随新快照计算。如果执行期间又改了 Input，当前 Run 仍读取提交时的输入，完成后提示会继续反映尚未使用的新内容。进行中的手动历史选择继续沿用阶段 B 的保护。
- 失败或取消保留原结果、原历史和相应提示。历史 Run、冻结值、Slot 及来源引用均经过不变性断言。
- B 原位迭代只比较本次选用的指令输入。自用的历史基准保持固定。D 继续拥有独立历史，消费实际冻结的 B 结果，重新执行时才读取 B 当前采用的版本。

[执行入口](../../../server/src/modules/workflow-runtime/api.ts) · [阶段 B/D 与 D2 定向用例](../../../scripts/workflow-canvas-output-b.test.mjs) · [画布复测](../../../scripts/workflow-canvas-output-c-browser.test.mjs)

## 实际修改文件

| 路径 | 用途 |
| --- | --- |
| `server/src/modules/workflow-runtime/canvas-output-inputs.ts` | 按快照比较实际消费的值、固定版本、端口和连线。 |
| `server/src/modules/workflow-runtime/canvas-inputs.ts` | 读状态时仅捕获参与比较的画布来源端口。执行调用沿用原参数与校验。 |
| `server/src/modules/workflow-runtime/canvas-output-authoring.ts` | 在现有 `sourcesUpdated` 读取路径传入同一数据库上下文。 |
| `src/server-mode/useProjectWorkflowNodes.ts` | 有画布输入来源时，随已保存 Canvas revision 刷新状态。 |
| `src/components/canvas/CanvasManagedOutput.tsx` | 复用现有状态文案区，说明结果已保留。 |
| `scripts/workflow-output-sources-updated.test.mjs` | 固定 AssetVersion、Text 内容归一化和画布来源定向测试。 |
| `scripts/workflow-canvas-output-b.test.mjs` | 补充 API/PostgreSQL 的 D2 定向用例。 |
| `scripts/workflow-canvas-output-c-browser.test.mjs` | 补充真实编辑、刷新、恢复原文、手动重跑与间接依赖的用例。 |
| `docs/architecture/phase-09/workflow-stage-d2-acceptance.md` | 本报告。 |

开工时工作区有 92 个跟踪文件带修改、95 个未跟踪文件，暂存区为空。本轮沿用当前工作区，不提交、不创建 PR、不合并或部署。未新增数据库迁移、状态字段、调度入口或 Provider 逻辑。

## 定向测试与已知事项

测试使用当前工作区的临时副本、隔离 PostgreSQL、桩 Provider 和本机 Chrome。构建产物在临时副本内生成。测试数字按运行器统计，包含父测试和子测试。

| 测试 | 通过 | 失败 | 跳过 | 已验证事项 |
| --- | ---: | ---: | ---: | --- |
| Typecheck、D2 文件 Lint、Chrome fixture 构建 | 3 | 0 | 0 | 本轮代码与既有类型合同。 |
| D2 比较规则 + Input 草稿、校验必要回归 | 9 | 0 | 0 | 固定版本、文本、画布来源及未消费端口、类型切换与输入合法性。 |
| 阶段 B API/PostgreSQL | 8 | 0 | 3 | D2 定向行为，B/D、历史选择、幂等、取消和固定结果的必要回归。 |
| 阶段 C Chrome · 最终复跑 | 4 | 0 | 0 | 编辑 Text 后只提示真实消费者，结果详情仍显示原文，刷新保留提示，恢复原文清除提示，主动执行一次后才提示间接下游。包含 D1 编辑器和 390px 结果恢复。 |

- **已解决的复测问题**。Chrome 首次启动早于构建完成。后续尝试分别遇到继续创作及重跑控件点击未命中、视口外摘要未触发加载。用例改为实际键盘控件，打开现有结果详情校验原文，保留原有拖拽连线验证。最终使用空白隔离库复跑。
- **未验证**。跳过的三项依赖 Linux cgroup v2，分别是定版图片生成读取、图片 Slot 基准和旧媒体落图。Image 的固定版本差异通过单测。真实 Image 环境和生产 Provider 诊断留给最终验证。
- **已知问题**。D1 记录的 W03 素材预览关闭时序问题不在 D2 范围。此轮没有重跑 W03 或进行全量验收。

## 最终验证准入

**D2 已实现，定向验收通过，具备提交全阶段最终验证的条件。** 正式目标环境的 Image 能力仍待独立确认。本轮停在 D2 验收，等待最终验证指令。

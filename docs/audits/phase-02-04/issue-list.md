# Phase 02–04 问题清单

按本次验收约定分级。P0/P1 项均为现存能力缺口，尚未更改产品代码；解决方案涉及资产数据模型与跨页面来源，需先确定统一数据契约再实施。

| ID | 级别 | 问题 | 证据 / 影响 | 建议 |
|---|---|---|---|---|
| P0-01 | P0 | 指定的 SoulPact 全流程不能连续完成 | 主应用项目种子只有 Ashfall、Mech Frontier、Forest Tales；SoulPact 只存在于 Phase 03 静态演示。Phase 02/04 的可持久化流程在 Ashfall 分别成功，但无法把 Canvas 资产送入 Phase 03 规范/版本流程，再交给 Agent。 | 先定义统一 Project、Asset、AssetSpecification、AssetVersion 的主存储与 ID/迁移兼容，再把 P03 页面适配到该来源；确认演示项目如何进入主应用。暂不建议用独立硬编码数据伪装联通。 |
| P1-01 | P1 | Asset Specification 的创建、编辑和保存没有持久化 | P03 浏览器点击“保存规范”后显示“演示模式：规范未保存”；`forge-demo-data-v1` 内容不变。主应用 `Asset` 类型没有 specification 字段或独立规范实体。 | 规范单独建模并绑定 Asset/Project；实际尺寸与目标规格分开存储，接入 Asset Detail 和保存/校验。 |
| P1-02 | P1 | Phase 03 版本历史是静态数据，无法建立真实版本 | 显示 V1.0–V1.3 四条硬编码历史；点击“创建新版本”提示尚未接入，主应用存储不变。主应用 `Version` 仅有递增 number/status/source 等字段，缺少独立稳定 version ID、恢复/派生记录。 | 明确 AssetVersion ID、父版本/来源、当前版本指针和追加式历史，再连通创建、选中、继续迭代及恢复行为。保留旧版本，不直接覆盖。 |
| P1-03 | P1 | 项目上下文与资产规范无法跨阶段共享 | SoulPact 项目/暗影剑士出现在 P03 硬编码 UI，不在主应用 Project/Asset 集合；P04 实测使用当前 Ashfall 项目，虽通过 SoulPact 文案描述任务，contextSnapshot 仍属于 Ashfall。 | 将相同的正式 Project ID 和 Asset ID 贯穿 Canvas、Context、Agent Task 和 Workflow；在启动执行前检查 projectId 一致。 |
| P1-04 | P1 | 审核与生命周期数据分属不同模型 | P04 的审核意见在 Phase 04 legacy WorkflowRun snapshot/reviews 中，同时统一执行存储持有 Approval 状态；主应用 Asset Version 有制作状态字段，但 P03 生命周期事件在组件内 state，不持久化且不关联 P04 ReviewRecord。不同页面的审核状态不保证一致。 | 统一审核记录的 owner、版本关联及状态同步规则；保留 Phase 04 历史快照只读兼容。 |
| P2-01 | P2 | 实际页面色值未使用已确认 Design Token | Token 文件定义 `#0B0F14 / #141B22 / #F08A3C / #39C6D6 / #9476F6`；`src/index.css` root 实际使用 `#101115 / #191b20 / #ff762f / #77cbd1 / #aa9adc`。Phase 03 又单独使用 `#101318` 等局部样式。整体仍在深色工业风范围，但品牌 token 与实现脱节。 | 在共享组件/样式回归中逐步接入已有变量；无需重做页面视觉。 |
| P2-02 | P2 | Canvas 的“分组”当前是对象类别，不是用户创建的组 | CanvasObject `group` 仅为 `reference | concept | note`；图层面板按类别分栏，画布信息中的“分组”统计类别数量。未发现可创建/命名/折叠/移动对象组的业务操作。 | 明确该阶段对“分组”的产品定义；如需要对象分组，再按低风险独立交互补齐并做保存/撤销验收。 |

## 已排除的问题

- P02 画布刷新失败最初来自本轮浏览器脚本等待错误容器 `.app-shell`；Canvas 路由本身使用独立 `.canvas-workspace`。修正断言后，刷新实测恢复 8 个对象，未确认产品缺陷。
- 本轮执行过程中没有发现浏览器运行时异常、破图、失败网络资源或非预期 HTTP 错误。

## 需要后续验收的功能（本轮未标记为问题已复现）

- 真实 PNG 文件像素尺寸、文件格式、目标引擎及导出产物；当前流程使用内置演示图，不产生真实导出文件。
- Canvas 平移/缩放/适应画布、对象多选/拖动/删除/复制、输入参考图文件内容、从现有结果继续迭代等完整交互矩阵。
- Workflow 模板搜索/分类/详情、节点删除/复制/拖动、参数编辑、单节点重试/取消等完整 UI 矩阵。模型级依赖、失败重试和取消保护有测试，但不等于所有 UI 控件均已验证。
- P03 Side by Side / Slider / Overlay 对正式 AssetVersion 的数据一致性及版本切换回写。

# 当前用户流程

> 下方 Image Promotion 的 Blocked 记录属于本次缺口审查快照。当前开发、功能联调和正式发布状态见 [Phase 09 状态](../README.md#2026-11-17image-promotion-当前状态)。

审查基线为 GitHub `main` `fb9c979a405c4b7a3df5a3fed6b4bfee5d341359`。以下操作由源码还原，浏览器未复跑。普通入口指登录 Server Mode 后进入项目画布，使用 Workflow 面板启动绑定的 Definition。

| 用户操作 | 当前可达路径 |
| --- | --- |
| 登录和进入画布 | 登录后默认进入项目列表。已有可编辑项目时，选择 Project → Canvas，自动打开或创建该项目的画布，零资产也可以操作。新用户没有 Project 时没有画布入口。画布对象编辑经带 revision 的 PATCH 保存，重开时 GET。 [工作台](../../../../src/server-mode/ServerModeWorkspace.tsx#L405) · [保存控制器](../../../../src/server-mode/useServerCanvasController.ts) |
| 添加和连接 | 普通画布可创建文本、导入图片、复制和删除图层、将对象绑定到固定 Definition Revision。Workflow 管理页可创建 v2 节点并配置数据边。画布上的专用 Workflow 创建表单只在 D01 Fixture 装配出现。独立的画布 Output 草稿走 Agent 提示词生成，身份为 Agent Task/Run。 [画布](../../../../src/components/canvas/CanvasWorkspace.tsx#L1598) · [v2 编辑器](../../../../src/server-mode/WorkflowDefinitionEditor.tsx) · [Authoring 路由](../../../../server/src/api/business-router.ts#L917) |
| 人工运行 Text | 在受控启用项目中，源码允许在 Workflow 管理页选择可执行的文本 manifest，配置 `asset.text@1 → ai.text.generate@1`，再回画布绑定并人工预检和 Run。当前普通入口没有同一 Run 的真实验收。项目 Workflow 页另有已接线的 `TextWorkflowForm → /workflows/text-runs`，服务端创建项目级 Definition 和 Run。该模板没有 Canvas 归属，也没有独立 Text Output 节点。 [项目表单](../../../../src/server-mode/TextWorkflowForm.tsx) · [模板](../../../../server/src/modules/workflow-runtime/text-template.ts) · [画布启动](../../../../src/app/service-access/execution-port.ts) |
| 查看并刷新 | 画布面板可读历史 Run 和节点 JSON，选中态按用户、项目和画布存储。项目 Workflow 页列出正式输出条目和资产化操作。正文由认证内容 API 和 Output Card 读取，Output Card 保存候选及版本历史。画布 Workflow 面板没有面向同 Run 的正式 Text Output 正文视图，`output.canvas@1` 写回与预览只接受图片。 [执行面板](../../../../src/components/canvas/CanvasExecutionPanel.tsx#L157) · [Output Card](../../../../src/server-mode/WorkflowOutputCards.tsx) |
| 人工保存 | 可从项目 Workflow 输出对同 Run 的 Text 手动 Promotion，或把候选收入 Output Card、保存卡片版本后显式保存为资产。资产详情可按固定版本读回。当前画布 Workflow 文本结果缺少就地操作或直接跳到已定位的结果。Image Promotion 产品门禁为 **Blocked**。 [Text 控件](../../../../src/server-mode/ServerModeWorkspace.tsx#L99) · [Promotion](../../../../server/src/modules/workflow-runtime/promotion.ts) |

### 三条验证边界

- **当前源码已接线。** Canvas 绑定、预检、运行、状态和历史已调用正常 Server API。环境启用后项目模板也调用正常 Server API。现行默认配置不提供真实 Text executor，普通画布的 Text Output 闭环尚未达到。
- **Fixture。** D01 的 Text 输入和参考图通过固定 Canvas 来源进入 Image generator，已提交结果经图片 sink 写回画布。C03 的 Text Fixture 从已预置 Definition 和绑定出发。各自有独立的 Run 证据。
- **历史限定集成。** D2 有真实一次 Text 与手动 Promotion 的同链记录，Chrome 为已存在记录的读取。D3 文档另记录正常 Server 项目级真实调用一次，有同 Run 输出读取。两者的源基线、入口和 Run 不同。完整证据见[能力矩阵](capability-matrix.md)。

普通 Canvas 的 guard 只要求项目权限、Canvas Revision 和有效 Definition 绑定。Production Plan 与 Agent Proposal 不参与这个启动路径。

# P09-C01｜Canvas Workflow Binding

日期：2026-11-12。范围仅为 C01；未进入 C02～C05。实现基于已验收的 G01 `summary/detail` 服务端投影。

## Contract

CanvasObject 可选保存 `content.workflowBinding`：

```ts
type WorkflowBinding = {
  workflowDefinitionId: string
  definitionRevision: number
  nodeId: string
  bindingVersion: 1
}
```

绑定使用 Definition ID、固定 revision 和 Definition 内稳定 node ID。Canvas 不保存 node parameters、edges、ports、NodeRun、执行状态或脱敏 Definition 副本。Workflow Definition revision 继续作为唯一执行图权威；旧对象没有绑定时保持原 JSON。

固定 revision 中找不到节点时保留引用并投影为 `node_removed`；Definition 无权限或不存在时投影为 `unavailable`，不会自动切换到 latest。跨项目 Definition、对象和 Canvas 均拒绝。

## Service

Local Canvas Service 新增 `bindWorkflowNode`、`unbindWorkflowNode` 和 `listWorkflowBindings`。绑定前校验项目、Canvas revision、Definition revision 和 node ID，并拒绝同一 Canvas 中同一 Definition/revision/node 的重复呈现。提交复用现有 Canvas revision、幂等命令和冲突控制。

Server Mode 新增：

- `GET /api/v1/projects/:projectId/canvases/:canvasId/workflow-bindings`
- `POST /api/v1/projects/:projectId/canvases/:canvasId/workflow-bindings/:objectId`
- `DELETE /api/v1/projects/:projectId/canvases/:canvasId/workflow-bindings/:objectId`

GET 先走 Session、Project Authorization、Canvas scope 和 `workflow.read`。Owner/Editor 可得到安全的 Definition 名称与 node type；Admin/Viewer 只能得到稳定 ID、revision、node ID 和状态。POST/DELETE 复用现有 `canvas.write`、CSRF、幂等键、项目事务、revision 冲突和安全错误映射；Admin/Viewer 无写能力。Server 通过既有 Repository 读取固定 revision，未新增数据库表或迁移。

## UI

Ashfall Canvas 的属性面板增加 Workflow Node 选择区：先选 Definition，再选节点，绑定或解除绑定。列表只展示可选择的 Definition/node identity 与 type，不把参数、边或执行状态写入 Canvas。现有画布布局、对象拖拽、缩放、图层和 Industrial Creative 视觉保持不变；绑定状态在属性面板内联显示。控件沿用既有 Select/Button，窄屏使用现有侧栏滚动与最小宽度约束。

## Local / Server

Local 继续通过 IndexedDB Canvas/Workflow Service 组合；Server 继续通过 HTTP 投影和 PostgreSQL Repository 组合。两种模式不互相回读，也不共享未经授权的 Definition detail 缓存。刷新时重新读取 Canvas、Definitions 和 Bindings；项目/账号/角色切换沿用现有请求代次与清理策略。Server 返回 `Cache-Control: no-store`，绑定只保存稳定引用。

## Tests

- C01 专项：`npm run test:p09-c01`，4/4 通过；覆盖稳定引用、无参数/边复制、坏 binding 拒绝、固定节点解析和解绑保留画布内容。
- G01 安全回归：`npm run test:p09-c01-g01`，18/18 通过。
- P09-B05-R1：21/21；R2：24/24；R3：29/29；R4：1/1 通过。
- 全量第一轮：`npm test`，428/428 通过。
- 全量第二轮：`npm test`，432/432 通过（新增 4 项 C01 专项测试被 test glob 纳入）。
- PostgreSQL 全量：`npm run test:postgres`，244/244 通过。
- 浏览器 G01：`npm run test:browser:p09-c01-g01` 通过；覆盖 owner detail、账号切换迟到响应、Viewer/Admin summary、Editor 改名、降权缓存清理、窄屏与退出。
- `npm run typecheck`、`npm run lint`、`npm run build`、`git diff --check` 均通过。

本轮未调用真实付费模型，未自动提交或合并代码。

## Risks

- Summary 的安全投影仍以 G01 固定白名单为准；后续若需展示更友好的标签，必须先扩展安全标签合同。
- `unavailable` 绑定保留引用但不可执行；C01 不做自动迁移、自动升级或跨项目导入。
- 绑定写入与 Definition 创建仍是两个命令；Definition 已提交而 Canvas 写入失败时，依赖既有操作日志与重试，不回滚他人可见的 Definition。
- UI 当前提供 Owner/Editor 的编辑路径；Admin/Viewer 的只读摘要能力由 Server API 授权矩阵保证。C02～C05 的图边编辑、整组 revision 升级和执行状态投影未实施。

# P09｜Graph 契约提案

状态：R1-01/R1-02 关键合同已由 ADR 批准；初稿以下段落为历史设计草案，实际 v2 类型与 B01 实现见 [实施记录](b01-implementation.md)。当前稳定基础见 `src/infrastructure/repository/domain.ts` 和 `docs/architecture/cross-phase-integration/09-final-domain-contract.md`。

## 兼容设计原则

- 不改写现有 `CanvasDocument` / `CanvasObject` 的必填字段，不改 TaskRun/WorkflowExecution/AssetVersion 的含义。
- 不新增与 `WorkflowDefinition` 平行的可执行 Graph 存储。Workflow Definition revision 是节点、端口、参数和边语义的权威数据。
- Canvas positions 属于现有 CanvasObject/Canvas 布局；旧对象与旧 JSON 原样保留。WorkflowDefinition 节点没有 layout。
- 现有 Definition 只有 `from/to` 的边。要表达端口、兼容类型和三种 relationType，须新增明确的 versioned contract/serializer 与 ADR；未批准前不得向冻结字段塞隐式语义。

## 建议的组合投影

画布侧消费的 Graph 是跨实体投影，而不是新的事实表：

```ts
type CanvasGraphView = {
  canvasId: string
  projectId: string
  schemaVersion: 1
  workflow: { definitionId: string; revision: number } | null
  nodes: Array<{
    workflowNodeId: string
    canvasObjectId: string | null
    position: { x: number; y: number }
    size: { width: number; height: number }
    registryType: string
  }>
  edges: WorkflowDefinitionV2['edges'] // 只读/编辑代理，唯一持久来源是 Definition revision
  viewport: { x: number; y: number; zoom: number }
}
```

这个投影的字段只用于说明数据流。CanvasObject 与 workflowNode 的稳定 binding 存储位置（兼容的可选 `content` 扩展，或新增轻量 binding 契约）是待批准决策；不得同时把 node config、edges 或 execution state 复制到 CanvasObject。Free Canvas object 不关联 Workflow node。

## Definition v2 边界草案

```ts
type DataType = 'text@1' | 'json@1' | 'material.image@1' |
  'material.video@1' | 'material.audio@1' | 'material.model3d@1' |
  'asset-version@1' | 'boolean@1' | 'any@1'
type Port = { id: string; name: string; direction: 'input'|'output'; dataType: DataType; required: boolean; multiple?: boolean }
type EdgeV2 = {
  id: string
  from: { nodeId: string; portId: string }
  to: { nodeId: string; portId: string }
  relationType: 'data'|'dependency'|'reference'
}
type WorkflowDefinitionV2 = {
  id: string; projectId: string; revision: number; schemaVersion: 2; name: string
  nodes: Array<{ id: string; type: string; parameters: Json; inputs: Port[]; outputs: Port[] }>
  edges: EdgeV2[]; createdAt: string
}
```

在真实实施前需把端口 manifest 放在 Node Registry 并校验 Definition 提交时提供的端口 ID 与 Registry 一致；避免用户伪造端口类型。节点存档/未知类型需可保留读取，不能把未知 node 丢弃后再次保存。

## 兼容 v1 规则（提案）

1. v1 `{from,to}` 读取时经 adapter 转成端口化视图，不更改原 revision 内容。
2. v1 节点的端口由 Registry 对应 type 确定；若找不到 Registry type，节点可只读呈现、禁止执行/保存破坏性更新。
3. v1 edge 默认转为 `dependency`，保留当前 `advanceNode` 对所有父节点成功的 gate 行为；不猜测 data mapping。
4. 用户显式保存 v2 时，创建新 Definition revision；历史 WorkflowExecution snapshot 保持原始 v1 payload 和行为。
5. PostgreSQL JSON payload/schema 若需适配，先增加兼容 Reader/Validator 与 PG/IDB contract tests；任何 SQL column migration 采用追加迁移、回滚/备份计划。

## 校验不变量

- Node / Edge ID 在同一定义内唯一，所有端点存在且 Project scope 一致。
- `from` 必须 output，`to` 必须 input；数据类型须由 Registry compatibility function 判断，`any@1` 仅接受显式白名单。
- `data`/`dependency` 构成执行 DAG；存在任一环即拒绝保存并指出节点/边路径。`reference` 不参与拓扑。
- 同一输入端口按 `multiple` 决定是否可多连接；required 输入检查按运行范围/已有固定输入分别进行。
- Asset Node 的 Asset/Version 必须同属当前 Project 且 Version 不删除，固定 version ID；禁止只记 `currentVersionId`。
- Workflow Definition 不存画布坐标、运行状态、Provider secret、Blob 或临时 URL；Canvas Graph 不保存 Asset 二进制和 NodeRun。
- Execution snapshot 固定 Definition revision 与实际输入引用，不能引用“latest/current”。

## 与冻结契约关系

P04.5 `WorkflowDefinition` v1 和 `WorkflowExecution` 已包含 revision/snapshot/NodeRun；P09 扩展端口/关系类型是语义版本升级。该提案现由 ADR P09-02 批准；v2 域类型和兼容 contract test 已在 B01 增量实现，IDB 与 PostgreSQL schema 仍未修改。

## R1-01｜绑定合同（Approved，替代上文单 Workflow 投影）

```ts
type WorkflowBinding = {
  workflowDefinitionId: string; definitionRevision: number;
  nodeId: string; bindingVersion: 1;
}
```

保存在 CanvasObject.content.workflowBinding；项目从对象聚合继承并校验。nodeId 是 Definition 内稳定身份，绝不采用 CanvasObject ID。一个 Canvas 可有多个 Definition 的绑定集合，一个 Definition node 可在多 Canvas 展示。每个 Canvas 对同一 Definition 固定一个 revision，每个 node 最多一个呈现；投影 workflow 字段改为 workflows 数组，key 使用 definitionId/revision/nodeId 组合。布局只写 Canvas；参数只写 Definition。

| 事件/派生状态 | 行为 |
|---|---|
| 创建 / valid | 验证项目、固定 revision、node；保存 Canvas revision |
| 最新 revision 增加 / update_available | 原绑定仍 valid；用户显式升级整组绑定，布局不变 |
| 新 revision 删除 node / node_removed | 原 revision 可读；升级预览列出失效对象，保留位置与原绑定、禁止执行，允许解除 |
| Definition 归档 / archived | 历史呈现可读，禁止新运行；不级联删 Canvas |
| Definition/revision 不可读 / unavailable | 保留引用，不披露跨项目或无权限资源名称，不自动换 latest |
| Registry 缺失 / unsupported | 保留原 JSON，禁止执行，允许移动/解除绑定 |
| 删除 CanvasObject / detached | 只删视觉对象；Definition node 和其他画布不变 |
| 删除 Workflow node | 新建 Definition revision；旧绑定不自动失效，升级后才 node_removed |
| 同 Canvas 复制 | 默认复制为不带 binding 的视觉占位；显式“复制工作流节点”经 WorkflowService 分配新 nodeId 再绑定 |
| 同项目跨 Canvas 复制 | 保留固定 binding，目标已有同 node 则选择已有对象 |
| 跨项目复制 | 拒绝携带 binding/Asset refs；须显式导入为新 Definition/Asset 并映射 IDs，首版不实施 |
| 刷新 / 并发 | 按固定 revision resolve；Canvas expectedRevision 冲突保留草稿；禁止覆盖与隐式升级 |

绑定状态是读取投影，不在 Canvas 存第二份执行状态。创建 Definition node 与 Canvas binding 采用稳定操作 ID：先提交 Definition，再提交 Canvas；后者失败保留可恢复操作，不回滚已被别人引用的 Definition。升级整个 Canvas 中该 Definition 绑定在一个 Canvas revision 中提交，缺失 node 保留为 invalid 标记的投影。

## R1-02｜v2 具体修订

保留现有命名 id/type/parameters，对应概念 nodeId/nodeType/config。每个 node 必须增加 nodeSchemaVersion:number、registryVersion:string；inputs/outputs 是不可变 Port manifest 快照并由 Registry 校验。Registry version 固定 catalog digest；模型版本另存在 parameters.model 配置，二者不可混用。

Data edge 必须有两个端口、类型兼容，**必然隐含执行依赖**。Dependency 不传值，from/to 的 portId 为 null；Reference 不调度，端口允许 null，非空必须有效。上文 EdgeV2.portId 因此修订为 string|null，按 relationType 作判别验证。端点必须同一 Definition；跨 Workflow data/dependency/reference 边均禁止，跨流程共享只经固定 AssetVersion。

v1 adapter 产生 dependency/null ports；未知 type 生成保留原 parameters 的只读 unknown manifest。v1 原记录及历史 execution 原文不写回。显式升级需确定 legacy type→Registry 映射并验证配置；不能映射时拒绝升级执行。端口类型升级必须显式配置迁移生成新 revision，禁止隐式 coercion。data+dependency 合集检查环，reference 环允许但遍历要 visited 集合。

发布顺序：备份与摘要→双版本 reader→validator/contract fixtures→新 writer capability gate→显式新 revision。回滚只关闭 v2 写入口并保留双版本 reader；不得降级覆盖 v2 数据。IDB 需要升级时沿已有备份机制，PG 只追加 migration；本轮不执行。

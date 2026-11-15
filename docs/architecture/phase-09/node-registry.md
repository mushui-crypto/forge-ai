# P09｜Node Registry 契约

状态：Definition Registry 已在 B01 实现；Executor Registry 在 B04 实现。生产 Registry 节点仍均不可执行，本阶段 Fake Executor 仅在测试装配。本表是能力清单与版本契约草案；每个 executor 必须以明确能力标识注册，不得根据 UI 节点名称推断可执行性。

## 建议 Registry Manifest

```ts
type NodeManifest = {
  typeId: string                 // namespace + semantic version, e.g. ai.image.generate@1
  category: 'asset'|'ai'|'processing'|'control'|'output'
  title: string
  inputs: Port[]
  outputs: Port[]
  parameterSchema: JsonSchemaRef
  capability: 'reference'|'local-mock'|'server-tool'|'provider'
  executorId: string | null
  permissions: string[]
  errors: string[]
  requiresProvider: boolean
  availability: 'available'|'mock'|'planned'
}
```

Registry separates manifests (editor + validator) from executors (trusted runtime). Client only receives safe model/capability options and cannot choose a credential or arbitrary URL. A node executor returns structured `ArtifactRef`/result metadata, not arbitrary code or Blob persisted in Graph JSON.

## 首批节点和能力声明

| 类型 ID（建议） | 分类 | 输入 → 输出 | 能力/权限 | 现状 |
|---|---|---|---|---|
| `asset.image@1` | Asset | fixed `asset-version@1` → `material.image@1` | 读取本项目固定 AssetVersion | Canvas/Asset 引用可复用；作为正式 Registry node 需新增。 |
| `asset.video@1` | Asset | AssetVersion → `material.video@1` | 读取引用 | 预览/占位；视频生成处理未验证。 |
| `asset.audio@1` | Asset | AssetVersion → `material.audio@1` | 读取引用 | 预览/占位；音频流程未验证。 |
| `asset.model3d@1` | Asset | AssetVersion → `material.model3d@1` | 读取引用 | 预览/占位；3D 编辑/处理未实现。 |
| `asset.text@1` | Asset | optional text input → `text@1` | 读取/传递文本 | 画布文本可用；Registry node 待实现。 |
| `ai.text.generate@1` | AI | text/image context → text | server provider, `agent.execute`, usage record | Server TokenBox Agent 支持结构化文本决策；独立 Workflow Node executor 尚无。 |
| `ai.image.generate@1` | AI | prompt + image refs → `material.image@1` | server image provider, `agent.execute`, cost boundary | P08.5 Agent tool 可真实生成并写入 AssetVersion；作为普通可编排节点待接入统一 Workflow Runtime。 |
| `processing.image.resize@1` | Processing | image + width/height → image | server processing capability | 未接入，标记 planned/mock。 |
| `processing.format.convert@1` | Processing | material + target format → material | server tool permission | 未接入，标记 planned/mock。 |
| `processing.background.remove@1` | Processing | image → image | provider/tool capability required | 未接入；不得展示“已真实抠图”。 |
| `control.condition@1` | Control | json + expression schema → boolean/selected branch | bounded declarative comparator, no dynamic JS | 未接入；先限制为白名单字段/运算符。 |
| `control.manual-approval@1` | Control | artifact refs → approved/refused | `review.decide`, actor authorization | Local Review/Workflow wait flow 可参考；Server Review 决策未开放。 |
| `output.save-asset@1` | Output | material + spec → AssetVersion ref | `asset.write`, Project scope | Local AssetService 及 Server Asset creation/version routes 可复用。 |
| `output.create-version@1` | Output | existing Asset + material → AssetVersion ref | `asset.write`, immutable version | append-version capability exists; link to NodeRun/Execution source needs server runtime integration. |
| `output.export@1` | Output | pinned AssetVersion refs → Export record/file ref | `export.create` | Local export file builder exists; Server snapshot create exists; Server binary generation/download incomplete. |

## Port compatibility proposal

- 兼容按精确数据类型版本为默认，例如 `material.image@1 → material.image@1`。AssetVersion ID 是稳定版本引用；material output 与 AssetVersion output 不可隐式互换。
- `json@1` 不允许承载 secret、Blob、data URL 或未校验的 script。端口需给 required/multiple/default 和 data sensitivity 声明。
- `any@1` 仅供明确支持任意 ArtifactRef 的 Manual Approval/Output adapter，不能绕开类型检查。
- 节点参数 schema 在 save/start 两个边界都校验；Server 重新校验权限与安全值，不能信任前端 form。

## 搜索、扩展与执行规则

Catalog 静态 manifest 可搜索分类/能力/权限，禁用 `planned` node 的执行入口；未知 `typeId` 仍保留原定义并给出“插件不可用”状态。插件执行只能 server-side allowlist；无动态代码、任意 HTTP/文件访问。模型 ID 选择从 TokenBox / Server capability catalogue 得到，记录实际选择到 Invocation/Execution snapshot。真实执行前单独确认成本/额度边界。

## R1｜版本与扩展合同（Approved）

Manifest 必须包含 typeId、nodeSchemaVersion、registryVersion、input/output Port schema、configSchema（固定 ID+digest）、capability、executorId+adapterVersion、permissions、providerRequirement 和 errorClassification。typeId 是稳定语义名称（表内 @1 视为节点主版本），nodeSchemaVersion 是配置版本；registryVersion 是不可变目录 digest；Provider modelId/modelRevision 独立保存。禁止用模型版本推导节点 Schema。

精确 manifest 版本缺失时只读保留，不用 latest 替换；兼容升级必须注册纯配置转换器、验证端口映射并新建 Definition revision。执行快照固定 manifest 与 adapter 版本。错误分类 validation/authorization/capability/transient/definitive/outcome_unknown 决定能否重试，不仅依赖 HTTP 码。Condition 在分支跳过合同批准前保持 planned。模型图像输入能力按 Provider 实际能力声明；现有纯文生图 adapter 不得假装支持 image-to-image。

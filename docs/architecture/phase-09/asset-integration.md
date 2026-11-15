# P09｜资产与版本集成

> **C03 复审（2026-11-13）：** C03-ENG 以固定版本 Text 非审核导出为当前交付范围。E1-B / Review **Deferred**，事后审核、Approved 和 Review ID 作为交付前置均 **Superseded**。Text API/PG 闭环通过，C03 保持开放，待确认 v2 入口并补同 Run Chrome 串联。 见 [C03 最终开发验收复审](c03-final-development-review.md)。下文相关旧门禁保留为历史。

> **当前依赖（2026-11-13）：** C02-04B 已开发关闭、生产发布仍阻断。E1-A 已关闭，E1-B / Review 仍延期，G03 非生产审查已关闭。下方为各轮历史检查点。见 [当前实施计划](implementation-plan.md)。

> 产品验收更新（2026-11-13）：**E1-A Accepted / Closed**。产品负责人已基于既有 17 业务场景、运行器 18/18、Chrome 8/8 及 67 字节真实下载证据正式确认；本轮不重跑、不修改证据。下方 Ready for Product Acceptance 为技术交付时快照；关闭不代表代码已提交或合并，不扩大 Text Export 范围。C02-04B Blocked、D1 非媒体通过但整包未关闭，E1-B/Review Deferred，G03 Planned。[既有验收记录](acceptance-matrix.md)、[Chrome 证据](e1a-evidence/browser-results.json)。

## E1-A 已实施的数据流与边界｜2026-11-13

**独立开发与非媒体依赖例外已获产品批准；Implementation Complete / Ready for Product Acceptance，未产品验收或 Closed。** Review 资产审核延期；下方先前“未开发/待批准”只保留历史。C02-04B Blocked、D1 整包未关闭、G03 Planned；冻结 R1-05/领域类型和执行中审批未改。

### 固定版本 → 文件

1. 用户在现有 Server Mode 导出模块选择 Text 资产及某个历史版本（不默认追随 currentVersionId），提交 `format: original, sources: [{assetId, assetVersionId}]`。复用 ServerModeService.prepareExport 与 Export Repository 的不可变 sourceSnapshot；兼容既有可为空的 reviews 字段，不创建或检查 Review。
2. 创建沿现有 Session/CSRF/项目授权/Receipt 同事务提交；新增按 project+key advisory lock，避免并发请求都查不到 Receipt 后各自建记录。异载荷同键继续冲突。UI 对同一选择保留命令 key 和 exportId，创建/生成响应丢失可继续原意图；刷新后从 prepared 记录继续生成。
3. `server/src/modules/server-mode/text-export.ts` 为唯一新增的 Text 读取适配，连接既有 AssetVersion/Asset/Material/asset_version_materials/material_references/Promotion Receipt，核对同项目、固定 Version snapshot、来源身份及 simulation。只接受 C02-04A-Promotion/text-output 产生的 Text；仅伪造 mediaType 或普通手动版本不能获取该能力。
4. 权威原文取 Material payload.content，按 UTF-8 编码；校验 round-trip、PG 字段/Material/Version 的大小、SHA-256、mock 及固定 association/Export/Promotion 快照一致。不依赖 storage_key，不读取或复制对象存储，不重新生成文本或 Version，不改换行/BOM/正文。
5. generate 在当前 Session/成员授权事务内锁 Export，保存 generating → ready 与固定 ExportFileMetadata，重复请求返回原 ready/file.id，修订历史只产生一次。ready 是“固定字节已验证、可按需交付”，不等同“已下载”；不建立第二份文件存储。失败回滚，未完成记录不标成功。已持久化的旧非重试 failed 状态不被强行重开。
6. download 再核对当前 Session、export.download、asset.read、Project/Asset/Version、未删除资产及原 Material/来源，持有读事务内的共享锁获取经校验字节，然后返回真实 HTTP 附件。下载中断可再次 GET；无长期下载令牌，撤权后新请求拒绝。下载本身不写 Version/Run。

文件名去路径/控制字符、限制 Unicode 字符数量并避开保留设备名，ASCII fallback 加 RFC 5987 UTF-8 filename*；MIME `text/plain; charset=utf-8`，no-store/nosniff/sandbox，提供字节大小、SHA-256 及 `X-Forge-Simulation`、`X-Forge-Asset-Version`、`X-Forge-Output-Id`、`X-Forge-Promotion-Id`。Simulation 持久保存在不可变 sourceSnapshot.material.mock/version.material.mock，详细 Workflow/Output/Promotion 来源保留原 Receipt 与 material_references，并在 generate 返回/下载元数据可追溯；不扩展冻结 ExportRecord。

### 最小 UI 与权限

`TextExportPanel.tsx` 由 ServerModeWorkspace 原导出页承载，复用 shadcn Button、原生带标签的 select 及 Industrial Creative 令牌；选择资产/固定版本、导出、查看结果、真实下载及失败提示，Simulation 明示。保留旧页面/画布/资产操作，无 UI 重设计；AbortController 与组件 scope key 隔离账号/项目迟到结果。现行策略不变：Owner/Editor 可创建/生成/下载；Admin/Viewer 仅可查看允许的导出记录，不能创建/生成/下载。

### 实测与范围

真实 API/Worker/PG 17 子场景通过，含无 Review、固定旧版本（currentVersion 改为**不同文本**）、size/hash/mock 损坏拒绝、四角色/跨项目/撤权/CSRF、同键并发、事务失败回滚、真实 HTTP 响应丢失、下载中断重试、failed/cancelled Run 中有效已资产化 Text。Chrome 8/8；通过真实 UI 鼠标操作落盘 67 字节 `.txt`，与原 PG 内容及 SHA-256 相同；验证键盘 Tab、刷新恢复、重复点击、390px 布局和撤权失败提示。[结果](e1a-evidence/browser-results.json)、[桌面](e1a-evidence/text-export-desktop.png)、[窄屏](e1a-evidence/text-export-narrow.png)。

不包含 ZIP/批量、媒体、审核、真实付费模型、G03 或 E1-B；旧 prepare 可保留历史行为，但不代表开放相应文件生成/交付。未发现本范围未解决 P0/P1；只申请产品验收本 Text 切片，不宣称 E1 整包或生产就绪通过。

---

## E1 Text Export 范围与审核依赖排查｜2026-11-13

状态：**范围修订候选 / Pending Approval（依赖例外及开发授权）；Not Implemented / Not Run。** Review 事后资产审核已按产品决策延期；普通创作、保存、下载、导出不要求 Approved。仅定向检查 Runtime、Text Promotion、AssetVersion、Server Export/Workspace、Review 与权限调用链及相关测试/Phase 09 规划，不是全仓架构审计。以下新增规划不改下方 R1-05 Approved 合同。

### 最小影响矩阵

文件位置相对仓库根目录；本表是当前工作区代码静态核对，不表示本轮测试通过。

| 模块 | 审核依赖 | 是否影响当前主链路 | 处理建议 |
| --- | --- | --- | --- |
| Workflow | Server Runtime `state.ts:26` 拒绝将 awaiting_review/needs_revision 混入此执行状态同步；`scheduler.ts:162` 节点全成功后结束；`output-reader.ts:11` 按已提交成功 Attempt 读结果，不检查 Review。旧 Local WorkflowService 有显式 awaiting_review/resolveReview 路径 | 未发现完成后强制审核、未审核不可读或 Runtime 自动创建 Review；旧执行中审批并非资产事后审核 | **保留** `server/src/modules/workflow-runtime/{state,scheduler,output-reader}.ts`；`src/services/workflow/workflow-service.ts:113–134,210–218` 的执行审批不取消 |
| Promotion | `promotion.ts:19–34` 只选择 succeeded Attempt 的 committed Text；Material/Asset/Version 与 receipt 显式创建，继承 simulation，不调用 Review | 不阻断；不要求父 Run succeeded，允许 failed/cancelled Run 中成功节点另存，不回写原 Run | **保留** `server/src/modules/workflow-runtime/promotion.ts`；调用权限沿 `server/src/modules/workflow-runtime/api.ts` |
| AssetVersion | Server `createAsset/appendAssetVersion/assetVersion` 无 Approved 校验；Version 类型不含审核状态。Local 的 `commitReviewOutput` 是审核专用分支，不是 create/append 必经点 | 不阻断；AssetVersion 与 Review 可选关联，不是必须被审核才能创建/读取 | **保留** `server/src/modules/server-mode/service.ts:154–187`、`src/infrastructure/repository/domain.ts`、`src/services/asset/asset-service.ts:165`；不迁移结构 |
| Export | `prepareExport` 查询同版本 Review 并写快照，但允许空集合；PG repository 校验固定版本/Material，不检查 Approved；generate/download 当前 501，非审核阻断 | 无 Review 状态门禁；有不必要的 Review 快照读取耦合。真正功能缺口是文本文件生成/下载未实施 | **调整候选** `server/src/modules/server-mode/service.ts:254–278`、`server/src/persistence/domain-repositories.ts:377–420`、`server/src/api/business-router.ts:368–380`。E1-A 不以 Review 创建/决策为依赖；保留冻结 `ExportSourceSnapshot.reviews` 及历史数据，可为空，不必重构既有 prepareExport。Local `src/services/export/export-service.ts:31` 同样只是快照收集 |
| Server UI | 导出候选过滤 deleted/currentVersionId，Owner/Editor 可准备记录；未依赖 approved/reviewId；审核 tab 是查询入口；没有可用的 Text Export 下载按钮 | 未发现审核阻断或“必须先审核”提示；当前版本选择/记录入口还不是指定历史 Text 版本下载闭环 | **保留现有 UI，后续最小接线** `src/server-mode/ServerModeWorkspace.tsx:75–76,135`（导出 JSX 同在 135 行）；不重设计。现有“依赖对象存储”提示在 E1-A 接入 payload 文本时应同步准确说明 |

### P0 / P1 / Deferred

- **P0（现有代码）：未发现审核门禁阻断普通创作、Text Promotion、Version 读取或 Export prepare。** 文件生成/下载未实现是 E1-A 功能缺口，不是假定的 Approved 阻断。
- **P0（规划门禁冲突，已在非冻结规划标记 Superseded）：** `implementation-plan.md` / `acceptance-matrix.md` 原 PC-05、第 5 项决策及旧 E1 审核范围要求 Approved 正式导出；本次产品决策替代这一要求。历史保留，不改变冻结契约或自动放宽整包顺序。
- **P1（本次审核相关交互）：未发现明确错误引导。** Review tab 保留历史查询不构成问题。现有导出入口仅当前版本/准备记录、对象存储提示不适用于将来的 payload 文本下载，属 E1-A 接入时需完善的能力/提示，不为此改本轮 UI。
- **Deferred：** `src/services/review/review-service.ts:27–45,49–101`、`src/infrastructure/repository/review-repository.ts`、`server/src/persistence/domain-repositories.ts:86–123,300–374` 的 Review/ApprovalAction 原子提交、目标 TaskRun 输入快照和旧 Workflow 状态同步均保留；这些约束仅影响旧审核路径，不强接为事后 Text Export 的前置。Server Review create/decision 在 `business-router.ts:363–366` 尚未开放，E1-A 无需补齐。
- **权限保留：** `server/src/modules/authorization/policy.ts:13–20` 将 review.decide 与 export.create/download 独立。当前 owner 全部允许；editor 可创建/下载；admin/viewer 可 export.read、不可创建/下载。该现状不是未来审核角色设计；E1-A 复用并专项验证，不把“无需 Approved”解释为四角色均可下载或可读 Prompt。

已只读定位 `scripts/p09-c02-04a-promotion.test.mjs`（Text 资产化及幂等/权限）、`scripts/p085-b-postgres.test.mjs:146–171`（Review 原子约束）、`scripts/p085-c1-identity.test.mjs`（角色策略）及 B Runtime 测试；历史断言继续有效，未修改/执行。原 Review 输入快照约束不接受事后产物是未来审核设计议题，不是 E1-A 需修复的问题。

### E1-A 最小范围（候选标签，非正式新增阶段号）

1. 仅 C02-04A 已显式资产化的 Text AssetVersion；不直接导出临时 Run Output，不自动资产化。
2. 单个指定版本的 original 原始 UTF-8 `.txt`，不加 BOM、水印、来源前缀或改换行；版本切换由用户明确选择。
3. 服务端按 projectId/assetId/assetVersionId 固定引用和持久快照，不追随 currentVersionId；复用既有 Export/Receipt 能力，详细接线另行评审。
4. 从该版本关联的 Material metadata payload.content 读取原文；当前 Text Promotion 无 storage_key，不套用媒体 GET/签名链接门禁，不引入媒体实现。
5. UTF-8 编码后校验 sizeBytes、SHA-256 与版本/Material 元数据一致；缺失或矛盾拒绝下载。
6. 校验 Session、项目归属、资源父子关系和当前权限，写操作保留 CSRF/幂等边界；读取/下载不因启动时有权限永久放行。
7. 保留可信 simulation/mock 和 Workflow 来源；在 Export 记录/下载元数据及 UI 标明 Simulation，原文不改，不声称真实模型生成。
8. 最小 Server Mode 指定版本导出/下载入口及状态、错误、恢复反馈；沿用现有组件/Industrial Creative；接入时检查键盘/窄屏，不进行 UI 重设计。

明确不含 Review 创建/决策、Approved 门禁、媒体导出、ZIP/批量、游戏工程构建、复杂交付审批、真实付费模型。`ExportSourceSnapshot.reviews` 兼容字段可为空；不删除历史 Review、不新增迁移、不改冻结契约。

### E1-B 延期范围

多角色资产审核、审核权限配置、审核流程和记录管理增强、正式交付审批、媒体及高级导出。此 E1-B 与 C02-04B 媒体 Promotion 不同，不复用正式阶段编号、不解除 B 的媒体资格。执行中安全确认及权限审批保持原实现。

### 依赖与退出

原 C02-04 整体 → E1 的批准顺序仍生效。仅针对 E1-A 申请最小例外：以 C02-04A Accepted / Closed 和 D1 非媒体适用项通过为前置，暂不等待 C02-04B、D1 媒体资格或新增事后 Review；**Pending Approval**，不等于可立即开发。G03 仍 Planned，当前只确认其在 C02-04 整体后触发，未查到独立的 E1 前置条款；不启动、不宣布通过，也不自动豁免潜在冻结要求。详见 [决策与依赖例外](risks-and-decisions.md#e1-a-审核延期及最小依赖例外2026-11-13)。C03/F 整包与正式交付验收另议，不因本切片被默认关闭。

本轮无业务变更，不运行测试。E1-A 开发后仅执行 [专项验收清单](acceptance-matrix.md#e1-a-专项验收计划2026-11-13)，不扩展无关测试。

---

状态：设计提案。主契约见 `src/infrastructure/repository/domain.ts`，素材实现见 `src/infrastructure/material/material-storage.ts`、`server/src/modules/storage`。

## 固定引用

Asset Node 的 config 保存 `{projectId,assetId,versionId}` / `ArtifactRef(kind='asset_version',id)`，以固定 AssetVersion 为默认。不得只存 asset ID/current version；用户切版本必须明确更新节点 input 引用，并生成新的 Definition revision/执行输入快照。CanvasObject `references[]` 已容纳 asset/version id，Canvas Material import 已以 MaterialRef 保存素材，不将二进制进 Canvas JSON。

校验时必须确认 Asset、AssetVersion、Material 都属于相同 Project，Asset 未删除，Version 未被 tombstone，Version 的 immutable material snapshot 与 Material metadata 一致。两个项目同名资产仍由 UUID/项目复合 scope 区分，名称绝不作为引用键。

## 生成结果到 AssetVersion

1. Node executor 完成外部调用，先得到服务端 MaterialStorage 已验证的 MaterialRef/Metadata（Local Mock 仍使用明确 `mock: true`）。
2. 调用现有 AssetService `create` 或 `appendVersion`，提供明确 specification、来源 lineage、changeNote、预期 asset revision 与 idempotency key。
3. `AssetVersion` 固化 specification snapshot、MaterialRef、actual metadata、source、parent version；已存在 Asset 使用 appendVersion 而不是覆盖字节。
4. NodeRun 输出记录 `ArtifactRef(kind='asset_version',id=versionId)`，WorkflowExecution/TaskRun 记录同一 ref；Canvas result node 按幂等 operation 插入引用对象，不复制素材。
5. Workflow lineage 建议扩展现有 `ArtifactSource` 可选 WorkflowExecution/NodeRun ID 或通过 AssetOperationReceipt/NodeRun refs 查源；冻结契约字段需经最小 ADR 审批。
6. History view 从 AssetVersion revisions 列表读取并允许选旧 version；旧版输入固定保留，不随当前版本自动漂移。

## 持久化差异

| 能力 | Local Mode | Server Mode |
|---|---|---|
| Material bytes | IndexedDB `materials` 与 MaterialStorage journal/metadata；URI `forge-material:///...` | 私有 RustFS/S3-compatible object；PG metadata、upload sessions 和 recovery jobs；短期 signed URL 读 |
| Asset & versions | IndexedDB aggregate/repository；immutable versions + current version pointer | PG rows/repositories；asset create/append version routes 可使用 project Material，AssetVersion-material association 有复合 Project FK |
| Canvas reference | Canvas Repository 检查本 Project Material/Asset/Version | Canvas PATCH checks Asset/Version ownership; Canvas payload cannot introduce arbitrary binary |
| 跨域提交 | ProjectCommandOperation/Receipt + recovery，不宣称跨多个事务原子 | 多表 PG transactions + persistent operation records；Object Storage 与 PG 仍有 saga/recovery boundaries |

`AssetVersion.material` 继承现有 P04.5 Frozen MaterialRef 语义。本阶段不建第二份 Asset table 或上传仓库。Storage C4/E 报告证明私有对象上传/下载与关联测试通过，但没有 object orphan 全量 reconciler / scheduler。

## 敏感参数与留存

Prompt、用户输入、模型 ID、节点参数按最小必要保存在运行/来源快照。API Key/TokenBox secret 仅在服务器配置，不能进入 Canvas Graph、Definition、TaskRun/Invocation input/log。模型/处理日志不写原始 secret；对 PII/大提示词设定可见范围/保留策略是实施前产品决策。

## R1-05｜隐私与生命周期合同（Approved）

Definition/Run 的安全摘要对 active 四角色可见；完整 Prompt、Node config、执行上下文、ModelInvocation input/output 仅 Owner/Editor 经独立字段权限检查读取；Admin/Viewer 返回脱敏投影，不把敏感字段先发前端。AssetVersion/source material 按 asset.read 和 storage 权限；来源提供 ID/模型/时间摘要，不隐式暴露原 Prompt。日志只保存/返回安全事件码、阶段、requestId 和裁剪后的安全描述；详细诊断限受控服务端审计。

持久化边界使用字段 allowlist 拒绝 API key、credential、Authorization、cookie、环境变量和动态 provider URL；异常使用固定错误码，不返回 stack/env/upstream body。用户文本中检测到凭据要拒绝并提示，不能只靠 key 名正则宣称完全脱敏。快照权限与当前项目权限绑定，不因启动时有权限而永久可读。

Definition 用 archive 保留 revision；Run/NodeRun/Invocation/lineage 保留历史且不可改写。保留期限由产品确认，未确认前不启用自动 purge。明确删除请求经权限、legal/业务保留策略和引用扫描处理；审计 tombstone 与内容删除区分，不能以修改旧 snapshot 达成静默脱敏。

临时 staging 与失败素材按 durable cleanup job 清理，只处理可定位、确认无引用且无待恢复 operation 的对象。AssetVersion、历史 Run 的固定输入输出和导出 snapshot 都是引用保护根；任何仍被引用 Material 禁止删除。Workflow 归档不级联删除版本/运行/画布绑定；历史显示 archived 来源。Local 数据留存由浏览器限制，Server 策略不自动作用到 Local。

校正：当前 WorkflowNodeRun.outputRefs 是 string[]，TaskRun.artifactRefs 才是 ArtifactRef[]。P09 使用 NodeRun 的版本 ID 字符串，并在不可变 executionPlan/output binding 明确端口与类型，不能直接写入对象数组。ArtifactSource 已有 workflowExecutionId，无需重复新增；node lineage 经 NodeRun outputRefs + Invocation operation 追溯，暂不扩展 AssetVersion 字段。

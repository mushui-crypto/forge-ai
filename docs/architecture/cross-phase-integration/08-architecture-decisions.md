# P04.5-A 架构决策与修订状态

## Approved｜D1 资产生命周期

资产支持名称、描述和标签编辑；审核状态由正式 ReviewRecord 投影。资产可进入永久保留的垃圾箱、恢复或经二次确认永久删除；永久删除保留任务和审核历史、保护活动操作及共享素材，并以持久 Journal、独立删除收据和幂等恢复协调跨存储步骤。

十项原始决策按用户确认标记 **Approved**；五项原始修订按本文档及 09–12 的约束标记 **Resolved**。P04.5-B06-01-R1-Canvas-C2 两项契约修订已获用户批准并冻结。契约冻结仅表示架构边界确定，不代表代码或浏览器验收已通过。

## Approved｜用户确认的十项决策

| 决策 | 状态 | 约束 |
|---|---|---|
| 版本号与展示 | Approved | 内部整数序号递增；首版 V1.0；标签非浮点数。 |
| 跨项目 Workflow 模板 | Approved | 复制到目标项目并获得目标项目的 Definition/ID/revision。 |
| 单 Run 活跃工作流 | Approved | 一个 TaskRun 同时最多一个未终结 WorkflowExecution；历史可有多个。 |
| 历史版本恢复 | Approved | 追加新 Version，保留被恢复版本 Specification Snapshot 和素材，不覆盖旧版。 |
| 同对象多个独立 Asset | Approved | 需用户明确选择，不根据名称或最近记录猜测。 |
| 单写者锁 | Approved | 项目级 Web Lock 不可用时只读/拒绝写，不能不安全降级。 |
| 现有 Task / TaskRun | Approved | 保留物理结构和历史 ID，通过兼容层扩展。 |
| 不可变资产版本 | Approved | AssetVersion 内容不可变；审核/生命周期独立。 |
| Workflow 可选 | Approved | TaskRun 可直接执行，无需 WorkflowExecution。 |
| 跨域恢复 | Approved | 持久化 Operation Journal、幂等 ID、域内收据和恢复回执；不声称 localStorage 跨 key 原子。 |

## Resolved｜本轮五项修订

Canvas C4 来源快照契约对齐：**Resolved**。`ExecutionContextSnapshot.canvasSource` 为可选、深只读的对象与捕获时间快照，独立于 ArtifactSource 来源标识；来源对象删除后历史快照保留。详见 [09](./09-final-domain-contract.md)、[10](./10-service-interface-contract.md)、[11](./11-state-transition-rules.md) 和 [12](./12-cross-domain-relationships.md)。

| 修订 | 状态 | 最终文档位置 |
|---|---|---|
| MaterialStorage：持久化素材、读取、存在性、元数据和临时清理 | Resolved | [领域契约](./09-final-domain-contract.md) URI 规则、[接口](./10-service-interface-contract.md) IndexedDB 字节/元数据/PinReceipt 与跨域恢复 |
| 统一 IdGenerator：UUID、碰撞、历史映射及失败 | Resolved | [接口](./10-service-interface-contract.md) IdGenerator、锁顺序、唯一注册表和幂等分配 |
| Project ID 显式保存与聚合继承 | Resolved | [领域契约](./09-final-domain-contract.md) 与 [跨域关系](./12-cross-domain-relationships.md) 的独立记录/嵌套记录矩阵 |
| AssetOperationReceipt | Resolved | [领域契约](./09-final-domain-contract.md) 不可变结构；[接口](./10-service-interface-contract.md) AssetRepository 原子持久化、查询和幂等重放 |
| Web Locks 失败及不支持时降级 | Resolved | [接口](./10-service-interface-contract.md) 和 [状态](./11-state-transition-rules.md) 只读、锁异常与刷新恢复验收 |

## Approved｜P04.5-B06-01-R1-Canvas-C2 契约修订

| 修订 | 状态 | 冻结约束 |
|---|---|---|
| 素材文件名 | Approved | `MaterialMetadata.originalFileName` 和 `save` / `saveMaterial.fileName` 使用 `string | null`；文件名参与 payload hash。旧记录缺字段只读归一为 `null`，不回写历史记录。 |
| Canvas 素材导入恢复 | Approved | `CanvasService.importMaterial` 以 Canvas 素材导入根操作协调上传和对象关联；根 Journal 与 Blob 暂存及素材收据在同一 IndexedDB 事务准备，Blob 不写入 JSON Journal。Canvas Repository 提交在后续独立事务执行，由 OperationRecoveryService 按稳定子操作 ID 向前恢复。 |

此 addendum 只冻结 C2 所需契约；不代表 C2 实施或验收已完成。根操作结构、状态、清理边界和事务限制见 [09](./09-final-domain-contract.md)、[10](./10-service-interface-contract.md)、[11](./11-state-transition-rules.md) 与 [12](./12-cross-domain-relationships.md)。

## 原审查决策的归属

| 原 ID | 状态 | 与已确认约束的关系 |
|---|---|---|
| D1 权威写入边界 | Approved | 每个实体一个 Service/Repository 权威写入口；切换时旧写路径冻结。 |
| D2 跨 key 恢复 | Approved | journal、稳定幂等键、同域收据及恢复入口。 |
| D3 审核与不可变版本 | Approved | 状态/Action 与 Version 内容分离。 |
| D4 历史 ID 与来源 | Approved | 稳定字符串 ID、可逆旧 ID 映射；冲突/未知暂停，不猜测。 |
| D5 快照及保护 | Approved | 迁移前完整保留 FORGE 旧数据原文；素材字节/元数据与清单纳入可恢复备份，不静默覆盖。 |
| D6 Task/Run 物理兼容 | Approved | 保留现有 Task/TaskRun ID 和旧字段。 |
| D7 无 Workflow 的审核 | Approved | ReviewRecord 关联 TaskRun，Workflow 和节点可选。 |
| D8 Mock 素材与比较 | Approved | 真实保存所选 Mock 素材引用；不得用静态图片/滤镜伪造不同版本。 |

## 实施和验证边界

后续仍须验证 IDB 是否被浏览器逐出、存储配额与数据恢复、旧客户端不参与锁时的切换、跨标签页/跨存储中断，以及实际浏览器全链路。浏览器存储清除或逐出不能由契约保证永久可用，须提供清楚错误和备份恢复；这些是实施风险，不是对 Approved 决策重新提问。P04.5-A 与 C2 契约现已冻结；C2 实施完成后停止并等待用户验收。

## H1 Export Contract Approval（2026-11-09）

状态：Approved。产品负责人批准 H1 最小 Export Contract Proposal；本节是既有架构决策的增补，不新建重复 ADR。

| 决策 | 状态 | 冻结结果 |
|---|---|---|
| 导出范围 | Approved | 单个原素材或 ZIP + manifest；正式指定版本，垃圾箱禁止新导出；无引擎构建 |
| 审核与快照 | Approved | 审核状态只记录；AssetVersion 和来源快照固定、深只读 |
| 权威数据 | Approved | ExportService / ExportRepository；同库 v4 增量 store，不重置或迁移现有数据 |
| 恢复与幂等 | Approved | 根 Journal、项目锁、Guard、revision、权威收据、稳定 ID；向前恢复 |
| 历史和下载 | Approved | 历史快照及文件保留；下载触发不等于落盘成功 |

规范定义见 [09](./09-final-domain-contract.md)、[10](./10-service-interface-contract.md)、[11](./11-state-transition-rules.md)、[12](./12-cross-domain-relationships.md)。契约已批准不代表 Service、UI 或 Chrome 验收已经实现。完成契约检查后直接继续 H1-02，无需再次产品批准。

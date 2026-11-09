# D1 资产契约缺口与最小修订提案

状态：待用户决策；本文件是提案，不修改已冻结契约或运行时。

## 已核实

- 冻结 Asset 定义包含 name、type、source、revision、currentVersionId，不含 description、tags 或状态字段。Specification 含 usage、visualStyle、target、constraints、referenceAssetIds；普通规范修改不产生版本。
- AssetService 已提供 list、get、updateSpecification、selectCurrent、restore、Material 读取；未提供名称/描述/标签更新和资产删除。AssetRepository 明确拒绝 deleteIds。AssetOperationReceipt 的 operationName 未包含元数据更新或删除。
- 状态与 Review/生命周期投影分离，不能将某个 Review 状态当作 Asset 的权威状态。Asset 页面目前在 App.tsx 使用旧数组和旧本地存储；其他页面仍依赖旧状态。

## 建议决策

1. 资产元数据：Asset 增加 description（string）和 tags（string[]），提供 updateMetadata 命令同时更新 name/description/tags，采用 Asset revision、项目锁、Journal 与幂等收据；旧正式记录缺失字段读取为空字符串和空数组，保留历史 Version 不变。新增收据 operationName `update_metadata`。具体兼容和恢复规则需写入 08–12。
2. 状态筛选：优先定义为项目内正式 ReviewRecord 派生的展示状态，并明确无审核记录显示“未审核”；若业务需要其他生命周期状态，应另行定义，不能凭旧 Mock 状态推断。
3. 删除语义：建议先确定是否提供软归档或真正删除，以及 TaskRun、Canvas、Review 和不可变 Version 的引用保护规则。现行契约不允许资产删除；无明确删除规则时保持禁用，Material 清理继续使用可信引用检查。

## 风险和本次状态

上述涉及冻结领域模型、命令与持久化语义，不能仅通过增加 Facade 实现。D1 完整验收所需的名称/描述/标签编辑、状态筛选和删除场景被契约缺口阻断；尚未修改 UI、业务代码或数据，尚未运行 D1 测试。已有 Contract Alignment 报告和 C4 验收记录可用作基线。

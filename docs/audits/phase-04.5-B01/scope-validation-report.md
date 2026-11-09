# 作用域校验报告

校验函数接收 unknown，检查真实运行时值；不会改写输入。结构无效、缺少非空项目 ID、非法 Unicode ID、global 记录的 projectId 非 null 等返回 VALIDATION_ERROR。存在两个非空但不同的项目 ID 返回 PROJECT_MISMATCH，不泄露目标记录内容。

| 对象 | 检查 |
|---|---|
| IdScope | global 不含 projectId；project 有非空 projectId |
| CommandReceipt | global 的 projectId 为 null；project 的 projectId 等于 scope 中的 ID |
| ProjectCommandOperation | 在上述基础上要求非空 targetProjectId；项目级 target 与两处 projectId 相等，全局 target 仅代表待创建项目 |
| AssetOperationReceipt | projectId 非空并等于调用方提供的预期项目 |
| MaterialPinReceipt | projectId 非空并等于调用方提供的预期项目 |

自动测试覆盖合法与非法 global/project、缺字段、两个不同非空 ID、全局 target、资产与素材收据的同项目和跨项目情况，确认失败时不修复原值。`ProjectId` 仍是字符串，值相等依靠这些运行时检查。

本阶段没有实现完整收据 schema、实际 Repository 读写与跨域外键校验；冻结契约中全局目录收据与项目聚合创建例外的提交校验，须在未来 Repository / Service 接入时执行。当前校验器不验证 operationId 等与 scope 无关的字段，也不宣称它们已完成端到端校验。

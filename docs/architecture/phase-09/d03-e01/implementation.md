# D03-E01 实施报告

基线为 `2da46bd9ac6b127333b0fc7409c9f7f5f13f2f7a`，D03-D 合并后的 main。[基线 CI](https://github.com/mushui-crypto/forge-ai/actions/runs/43820307249/job/133141627382)

E01 接通正式 Brief、Plan Revision、Workflow 目录和固定 Revision。现有 Production Plan Service 提供版本读取与依赖摘要。Workflow 读取复用 D02 目录及现有 Definition Repository。所有业务读取均限定服务端项目，使用现有 Agent Run/Invocation 审计。生产上下文步骤不能和其他工具组合，Worker 依确认版本确定性读取。详见[工具契约与权限](context-contract.md)。

本次改动覆盖 Agent 计划说明、Server Tool Registry/Schema/Runner、Production Plan Service、Workflow 上下文投影、专项 Fixture 和本目录。没有数据库迁移。现有 D03 Plan、Run、Output、Selection 与 AssetVersion 的业务路径未调整。

## 验收证据

`scripts/d03-e01-context.test.mjs` 使用隔离 PostgreSQL、对象存储 Fixture 和本地规划 Stub。测试经已有 Orchestrator、人工确认、队列和 Runner，检查三个已提交 Invocation 的状态、输出和版本来源。计划含跨项目字段、未注册工具或读写混合时被拒绝。工人执行含注入文字的 Brief 时 Stub 只收到首次规划调用，未收到任何上下文读取结果。viewer 的 Invocation API 仍是摘要。

测试使用正式 D03-A API 创建真实版本，再制造不一致的未确认草稿，证明读取固定历史版本。专项涵盖未提交、未确认、未知版本、项目和成员隔离、Workflow 归档、引用、未登录和多任务拓扑。人工确认会增加一个 Agent TaskRun 和一个持久 Job，Worker 执行前后 Workflow Execution、TaskRun、Task、Job、AssetVersion、Material Reference、Plan Revision、Selection Revision 计数完全相同。Invocation 追加属于已有 Agent 审计。

初次专项运行发现测试在事务包装外断言业务错误码，随后修正并补充运行记录的错误码读取。另两次 Fixture 运行发现桶初始化和归档路由路径错误，均保留原始日志。测试未删减原断言。

## E02 前置条件

E02 可在 E01 产品验收后使用这些固定版本和身份。应保留不可信文本边界，限量转交上下文，按同一 Project、Brief 与 Base Revision 重验输出，且不得赋予提案模型调度或写入工具权限。人工采纳到 Draft 和用户独立发布正式 Revision 仍属于后续阶段。

Workflow 描述为可选投影，现有定义缺字段时返回 null。目录活跃和归档是持久状态，图校验不能替代 Runtime 能力探测。真实 Provider 与 Image Promotion 生产资格未验证。

[专项测试及回归结果](test-results.md)

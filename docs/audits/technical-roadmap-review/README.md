# FORGE AI 技术路线与仓库审查

审查日期：2026-11-09（Asia/Shanghai）

## 结论

当前工作区已包含 D1–I1 后的正式 Service Graph、IndexedDB 领域存储、Journal / 恢复、Mock Agent / Workflow、AssetService / MaterialStorage，以及一套尚未接入正式执行链的 TokenBox LLM / Image 调用入口。代码有明确的 P05–P07 基础，但尚无证据证明真实模型生成已发生；P08 真 Agent 编排与 P09 真实资产生产闭环仍未实现。

必须区分本地工作区与 GitHub：本地 `HEAD` 与 `origin/main` 同为 `26be601fc40ef96621eafad5ea0a021eed87637e`。审查开始时有 10 个已跟踪文件修改、506 个非忽略未跟踪文件。`server/`、`src/ai/`、`src/services/`、主要新基础设施及 D1–I1 报告均未进入 Git 索引。GitHub 上的私有仓库 `mushui-crypto/forge-ai` 目前只有 `main`，其代码仍是早期 UI Demo；因此“本地尚未正式上传”成立，但远程仓库本身已经存在。

## 本轮范围

- 只读检查本地代码、测试脚本、现有报告、Git 状态及 GitHub 私有仓库的默认分支。
- 新增本目录审查文档；只对两份旧验收文档中的设备路径做相对化，并忽略本机 Codex skill 配置。不改业务代码、契约、用户数据、Git 历史或远程仓库。
- 未运行测试、类型检查、Lint 或构建。报告中引用的 PASS 来自 2026-11-09 的既有本地验收记录，不等于本次重跑结果。
- 没有执行真实 TokenBox 请求；没有接触 Notion。

## 文档

- [P01–P09 实施状态矩阵](implementation-status-matrix.md)
- [当前架构图谱](current-architecture-map.md)
- [Provider / TokenBox 接入审查](provider-integration-audit.md)
- [Agent Runtime 审查](agent-runtime-audit.md)
- [ModelInvocation 审查](model-invocation-audit.md)
- [真实资产生产差距](production-pipeline-gap.md)
- [安全与成本审查](security-and-cost-audit.md)
- [GitHub 上传准备检查](github-repository-preparation.md)
- [下一阶段建议](next-phase-recommendation.md)
- [未决问题](unresolved-issues.md)

## 状态口径

矩阵状态针对**本地工作区的现有实现**，不是 GitHub `main`。已完成只表示对应 Mock / Service 范围有代码和历史验收记录，不表示真实模型生产就绪。远程提交状态在每阶段另行说明。


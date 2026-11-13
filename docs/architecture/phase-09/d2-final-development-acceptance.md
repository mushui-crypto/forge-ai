# D2 最终开发验收｜2026-11-13

**Development Accepted / Closed。** 关闭范围为已批准的首个非流式 LLM Text 节点，以及在指定隔离项目上的正式 Output Commit、手动 Text Promotion、固定版本下载与 Chrome 回读。真实 Provider **Verified**。默认 Server 的用户入口及发布就绪由后续工作负责。

| 条件 | 证据与结论 |
| --- | --- |
| 真实 Provider、项目与模型 | Notion「魂契」映射到隔离库 `forge_ai_test` 的 Server Project `be2b6ab1-625f-4839-98a5-c84e44f294bc`。TokenBox 返回真实请求 ID 和模型 `gpt-6.1-sol`。上轮只发送一次非流式请求。 [映射](d2-soul-project-mapping.json) · [真实验收](d2-real-text-evidence-2026-11-13.json) |
| 调用归属与用量 | 真实记录关联 Execution、TaskRun、NodeRun、Attempt 1、Invocation、Operation 和 Output，后续 Receipt 指向同一固定版本。用量为输入 27、输出 79、总计 106 tokens。供应商实际账单金额未核对。 [完整 ID 与用量](d2-real-text-evidence-2026-11-13.json) |
| 权限、限次、异常 | 项目 allowlist、active Owner/Editor、派发前权限复核、PG 持久调用额度及每 Run 一次。隔离 PG 定向测试覆盖撤权、同键重放、取消、超时、租约过期和恢复时零重发。未决保留额度并记 `outcome_unknown`，持久结果沿原 Attempt 恢复。真实运行配置限定一次调用，异常验证复用 stub 证据。 [测试](../../../scripts/p09-d2-text.test.mjs) · [事务保护](../../../server/src/modules/workflow-runtime/state.ts) |
| Chrome 5/5 | 打开同 Run 的 Attempt 和 Output，通过 Chrome 中的认证 API 核对 Invocation/usage，打开已保存版本、下载既有固定 Export，完整刷新后恢复。五项通过，零 POST。Invocation、Version、Receipt、Export、Execution 计数保持一致。 [机器结果](d2-chrome-evidence/result.json) · [复验脚本](../../../scripts/lib/p09-d2-browser-existing.mjs) |
| 字节与固定版本 | 固定下载引用 `0c7a51d2-da02-40ae-8428-fcc85610fe15`，69 UTF-8 字节与原始 Output、Material 逐字节一致。SHA-256 为 `97c29afc00dd87b26256e3cccca4b7a442c42afd9f1c67caa48dab245e0cb304`。真实请求、API 交付与 Chrome 补验使用同一组持久 ID。 [真实记录](d2-real-text-evidence-2026-11-13.json) · [Chrome 下载](d2-chrome-evidence/04-fixed-download.png) |

真实首轮 Chrome 完成绑定和启动，Attempt 展开超时后经正式认证 API 完成交付。后续 Chrome 补验修正脚本定位，读取既有成功记录。两轮证据共同满足开发退出范围。保留原始失败记录和既有 Chrome/API 证据。

**D2 关闭无剩余开发阻断。** 默认 Server 组合仍未启用真实 Workflow Executor，真实调用使用隔离验收装配和预置 Definition。普通用户启用、创作入口、供应商账单对账及生产发布另行处理。P0-02 仍 Open，Phase 09 生产发布仍 Blocked。 [阶段收口](phase-09-closeout-review.md)

本轮复审复用已有证据，未重新调用模型或执行完整回归。

# TokenBox 真实联调准备（Proposed，未执行）

| 检查项 | 当前证据及门禁 |
|---|---|
| 模型、配置和密钥 | [组合根](../../../../server/src/index.ts) 限定 Workflow Text 模型、要求 HTTPS，并含限定项目与全项目开关；Image 单独开关。凭据由 [Gateway 配置](../../../../server/tokenbox-gateway.mjs) 在服务端读取。需验证目标环境实例、出站 allowlist、密钥轮换、客户端包和日志不含凭据。 |
| 调用路径 | [Adapter](../../../../server/src/modules/agent-runtime/tokenbox-adapter.ts) 走 chat/completions（Text、结构化和 SSE）及 image generations/edits。D2 [执行](../../../../server/src/modules/workflow-runtime/d2-text.ts) 经 Runtime 派发预算及 Invocation，E02 [生产建议](../../../../server/src/modules/agent-runtime/production-proposal.ts) 只在注入测试 Adapter 开放。 |
| 超时、取消 | Adapter 使用 AbortSignal；结构化和图片有不同期限，E02 另有请求期限。取消 HTTP 或杀 Worker无法证明 Provider 未执行或未计费。Unknown 保持待核对，需求侧不自动重派。 |
| 幂等、并发、重试 | Runtime 状态、租约、收据提供本地防重；Adapter inFlight 为进程内，不能作为跨实例账户预算。部分错误保留 retryable 元数据，不代表可以重发未知请求。验证 429/5xx、超时、断流与失联均在 Fixture 注入。真实首轮不自动重试，退避仅适用于证明未派发的候选后续策略。 |
| 用量和费用 | Adapter 记录模型、请求 ID、状态、可用 Token；P09-D 覆盖 null usage。计费单、货币价格、图片成本、账户共享约束和扣费上限 Unknown。缺用量时暂停新样本，待供应商账单核对。 |
| Schema、注入及工具 | E02 Proposal 本地 Schema、DAG、固定作用域与授权验证。模型文本无写权限，保存和执行以应用事务为准。联调先用纯合成文本，生产建议结构化路径必须单独验收。 |
| 长度和解析 | 纯 Text 有应答字节上限；请求字节限额和不同调用者的上下文策略分散。SSE 已限制累计内容，应再验证总帧/缓冲上限、非流式 JSON/图片 HTTP 体在解析前的限额、最长上下文拒绝或显式裁剪。禁止裁剪掉固定授权条件。 |
| 日志和隐私 | Adapter 事件记录状态、用量、请求与调用者关联字段；Invocation 的详细载荷另需权限、去敏、保留及删除演练。生产不记录原始提示词、结果全文、Authorization 或带签名对象 URL。对日志导出运行凭据及跨项目扫描。 |

## 首轮最小配置与通过标准

1. 先完成 V01/V02 的零费用 Fixture 门禁。经产品、安全和预算负责人批准后，使用私有 Linux 测试环境、单 Worker、独立 PG / 对象前缀、单用户和专用 Provider 账户。输入合成，模型与项目都固定。默认开关关闭，调试网关和外网入口不暴露。无生产数据。
2. 首轮允许一个普通 Workflow Text 样本。候选模型为当前代码限定的 gpt-6.1-sol，仅 HTTPS chat/completions 非流式。不允许 Image、其他模型、批次或 Agent 直接执行。结构化 Proposal 是独立候选，须先完成真实响应边界的设计审批。
3. 提案预算为并发 1、最多 1 次计费派发、输入目标 ≤ 1,024 tokens，输出 ≤ 256 tokens。金额硬上限须在实际价格及可用账户硬限额核对后由产品批准；未设金额上限不得开跑。任何超时／Unknown、账单不符、缺少用量、模型或权限不符即熔断，禁止自动重试。下一样本需重新审批。
4. 存证链包含项目、固定 Definition Revision、TaskRun/Execution/NodeRun、Invocation、Provider 请求 ID、Output 和读取结果。以本地和供应商两侧计数一致、有效输出可回读、无额外派发、禁用后新请求被拒且旧历史可读作为成功标准。错误及崩溃场景先用 Fixture 验证。
5. 回退顺序：关模型开关和出站、保留运行历史与账单 ID、暂停新派发、将 Unknown 留作人工核对。撤销临时凭据后，按测试数据保留策略收尾。Image Promotion 始终单独 Blocked。

# D03-E02 实施说明

以 E01 合并后的 `2e5a3120d2cbfa69c79682777bc02a90c83fff2b` 为基线。预览协调器通过现有 Server Tool Registry 调用 E01 的 Brief、Plan 和 Workflow 查询，再使用现有 TokenBox Adapter 的结构化入口、派发门禁与用量日志。Fixture 仅替换 Adapter 的传输层。生产环境没有启用预览的配置路径。没有创建新的 Agent Runtime、任务调度器或模型通道。

HTTP 层识别会话与项目权限，预览在读取、模型派发前和返回结果前复查当前成员及会话。模型没有工具调用面。建议通过严格的本地 Schema、目标任务白名单、D03-A 任务解析和拓扑校验，再核对新增的 Workflow Revision。模型不能创建 Agent Task、Workflow Run 或资产。预览不会更新 Plan Draft、正式 Revision、Selection 或 Proposal 表。

同一项目和操作者的 requestId 在现有 command_receipts 事务锁下占位。收据只含请求指纹和占位标志。成功预览仅保留在进程内，最长 5 分钟、最多 128 条。正常重放返回已有预览，并发重放或进程中断后在没有缓存时返回 409，防止重复派发。请求与占位冲突、取消、超时和不确定结果均无自动重试。用户可以显式使用新的 requestId 请求新预览。

[契约](proposal-contract.md) · [验收矩阵](acceptance.md) · [测试结果](test-results.md)

## 后续阶段

E03 可复用经校验的预览结构、来源身份与变更列表。服务端须在持久化或审核时独立复核权限、Brief/基准版本和 Draft 并发状态，不能信任浏览器回传的预览或进程缓存。审批、将采纳结果写入 Draft、正式版本提交和独立数据保留策略均需后续验收。真实 Provider 生产资格、Image Promotion、任务执行和成果控制保持原有门禁。

回滚可撤销本 PR，保留无业务内容的防重收据。没有 Schema 或既有历史数据变更。

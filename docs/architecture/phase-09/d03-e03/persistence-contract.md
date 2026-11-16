# D03-E03 Proposal 持久化契约

`POST /api/v1/projects/{projectId}/production-plans/{planId}/proposals` 复用 E02 请求。只有隔离测试 Adapter 启用该入口；其他环境保持原有 404。服务端从固定版本读取 Agent 上下文，校验模型输出，保存并返回 Proposal，客户端不能提交 Proposal 内容。

`GET …/proposals` 返回每页最多 20 条摘要。可传 `after` 为之前返回的 `nextAfter`。按 `(created_at,id)` 倒序排序，游标必须属于同一项目和计划。摘要包含 ID、操作、摘要、两个版本、创建人、创建时间、状态和变更数量。`GET …/proposals/{proposalId}` 返回快照、完整差异、风险、假设、来源和审核状态。仅 owner/editor 可读，项目或权限不匹配返回 404。

复用 025 的复合主键和 Brief/Plan Revision 外键。服务端分配 Proposal ID，使用 JSONB 存放 E02 已校验的结构化差异及 source、schemaVersion、createdBy、原请求 ID、上下文指纹。数据库 `decision = NULL` 表示 pending。创建后没有内容更新、审核或 Draft 写入路径。历史差异使用原版本 before/after；Draft 后续修改和 Workflow 归档都不重算快照。新增别名 `proposal:NAME` 保持预览身份。

## 请求恢复

| 阶段 | 同一 requestId 的处理 |
|---|---|
| 验权/版本失败且未占位 | 无派发。修正输入后可重试。 |
| 占位后因中断、模型未知或事务未提交 | Reserved。原请求停止派发。 |
| Proposal 和成功收据已提交 | 返回同一 Proposal。任意实例均可读取。 |
| 数据库提交确认丢失 | 下次查询成功收据。存在则恢复原 Proposal，否则保持 Reserved。 |
| 相同键改变输入 | 409 幂等冲突。 |

占位复用 E02 的项目、操作者、请求指纹与锁。模型等待在事务外。保存事务插入 Proposal 和 `proposal-committed` 收据，收据只留 Proposal ID。已有 E02 仅预览的请求保持其原语义，不能借 POST proposals 重派。已成功保存的结果不依赖预览缓存。

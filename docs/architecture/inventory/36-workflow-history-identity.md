# Workflow 列表游标与历史快照的字节契约

2026-12-01 核对远端 main `66d287e476cca4e690cfce738a62db7dba8676f1`。PR142 的 inventory/35 在 `f273ca884e9aef905643e5ae929165cd3c7e7fa4` 提出这两组候选。该 PR 的制作计划 service、lineage、测试与 inventory/17、35 共五个文件均归事项 72 首批。这里单独记录 Workflow，用同一基线即可验证和回滚。

## 调用方与契约对照

|真实入口|基线和迁移后的契约|
|---|---|
|Workflow API → execution-read-model.list|项目、status、definitionId 共同限定续页。缺省条件写 null，空 status 仍编码为空串，空或超长 definitionId 拒绝。游标外层为普通 JSON 的 UTF-8 base64url，字段依次为 projectId、createdAt、id、filter。只有 filter 使用域内递归编码。|
|列表响应和边界|readModelVersion 为 1，items、executions 返回相同摘要，含 id、workflowId、definitionRevision、status、createdAt、completedAt、nodeCount。limit 缺省 20，范围 1–100。按 (created_at,id) 倒序严格取下一页，多读一行决定 nextCursor，末页或空页返回 null。INVALID_CURSOR、INVALID_LIMIT、INVALID_STATUS_FILTER、INVALID_DEFINITION_FILTER 沿用原有校验。nodes、events、outputs 继续使用各自游标。|
|WorkflowPersistence 创建、getSnapshot、loadCreated|content_hash 为五个字段 executionId、projectId、definitionSnapshot、contextSnapshot、executionSnapshot 编码后的 UTF-8 SHA-256 小写十六进制。PG 回读重算，返回 snapshot 和 contentHash；查无快照返回 null，重放时缺失或校验不符为 INTERNAL。公开 verify 在编码异常或摘要不符时返回 false。|
|请求幂等与旧任务|requestHash、带 fingerprint 的收据查找及重放使用相同 hashWorkflowValue。旧 private admission 还核对快照完整性、定义、schema 与绑定。持久层控制事务、访问范围、幂等冲突和重放。|

两个旧函数都先处理数组，再取对象自身可枚举字符串键值对，按 JS 字符串顺序排列，逐项拼接；原始值使用 JSON.stringify，未产生字符串时补 null。数字键按字符串排序，数组顺序及稀疏位置保留，显式 undefined 写成 null。BigInt、循环引用及抛错 getter 继续沿原有错误路径传播。Item52 value-identity 对 undefined 的处理不同，PR142 的 replacer 又遵循 JSON.stringify 的整数键枚举顺序。

## Deletion Test 与兼容证据

删除列表私有 stable，snapshot-integrity 直接提供 canonicalWorkflowValue。两个调用方使用一份递归实现；列表只传原筛选对象，校验方只传原摘要输入。调用方无新增预处理、持久化字段或依赖包。临时移除唯一的键排序后，基线游标字节和基线摘要两项断言均失败，恢复后均通过。

在同一主机用临时 PostgreSQL 库运行 p09-b02-persistence、p09-b03-execution-api、workflow-execution-read-model 和两条固定字节样例，旧实现与候选均为 88/88，零跳过。新增样例使用基线生成的合成游标和摘要，覆盖同毫秒 ID 边界、末页、跨筛选、数字键、Unicode、缺失值及篡改，读取生产历史数据不在本次授权范围内。候选另通过 D1 API 重启前后兼容读取、typecheck、lint、生产构建和 Item29 依赖检查。浏览器及完整 Linux 媒体验收未运行，本批变更限于服务端编码。

本次止于两份同义递归。回滚代码即可恢复各自编码，无数据迁移。若后续处理 inventory/34 的写入恢复，需先区分提交前失败与提交后响应中断，再验证原收据重放；checkpoint 工具链仍等待必跑子项被错误跳过的反例。

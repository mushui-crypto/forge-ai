# Security Audit 报告

新增 `security_audit_events` append-only 记录表；字段包括 actorId、projectId、action、resourceType、resourceId、result、requestId、timestamp。无请求正文、Cookie、Session token、密码或 API key 字段。迁移 007/008 触发器拒绝 SQL UPDATE/DELETE/TRUNCATE。

`SecurityAuditService` 可追加结构化事件。当前 C1/C2 既有路径尚未接入该 writer，因此登录失败、C2 角色变更、Owner 转让等已有事件尚未由这张表统一采集；不会冒称采集已完成。HTTP access log 只记录方法、路由模板当前值、状态码、Request ID 和时长，需注意路由含资源 ID 时的最小化风险。

PG 测试确认 append 成功且 DELETE 被数据库触发器拒绝。生产角色权限/保留周期、只读审计导出仍待部署设计。

# Database Error Handling Validation

## 已修复

- `withTransaction()` 与 `migratePostgres()` 的连接池获取位于统一错误边界；连接失败映射为可重试 `UNAVAILABLE`，stage 为 `connection`。
- Repository Pool/Client query 经 `mappedExecutor` 统一映射；SQLSTATE 冲突为 `CONFLICT`，数据约束为 `VALIDATION`，其余查询失败为通用 `INTERNAL`，stage 为 `query`。
- BEGIN/COMMIT 等控制边界为 stage `transaction`；迁移错误为 `migration`；revision/serialization/deadlock/unique 冲突为 `CONFLICT/concurrency`，不混作服务不可用。
- `PersistenceError.cause` 保留原始异常供服务端诊断；错误 message 不包含连接 URL、凭据、SQL、PG detail 或堆栈。
- 连接失败时无 client 可释放；成功获取后所有成功/失败路径都在 `finally` 释放。ROLLBACK 失败不会覆盖原始异常。

## 故障注入测试

注入 Pool 测试验证 ECONNREFUSED → `UNAVAILABLE/connection`、cause 保留且 message 无 secret；查询 SQLSTATE → `INTERNAL/query`；COMMIT 连接故障 → `UNAVAILABLE/transaction`；查询和提交失败路径均断言 client release。

结果：故障注入与真实 PostgreSQL 集成测试通过；完整套件 3 次各 184/184。

## 限制

未来 API serializer 必须白名单输出 `code/message/requestId`，不能序列化整个 Error 或 `cause`。当前 API 还未连接 PG Repository。

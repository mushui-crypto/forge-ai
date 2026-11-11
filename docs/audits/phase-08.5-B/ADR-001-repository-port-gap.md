# ADR-001：PostgreSQL 与现有 Repository 的端口边界

**状态：已记录；本阶段不改变冻结契约。**

## 背景

当前 `src/infrastructure/repository/` 提供多个 IndexedDB 专用 Repository 工厂；它们依赖 `DatabaseManager`、浏览器锁和 `AsyncResult`，没有共同的存储无关 Repository 接口。直接替换存储实现会把 PostgreSQL 事务、隔离和并发语义错误地伪装成 IndexedDB 语义，或迫使改动已验收业务行为。

## 决策

P08.5-B 在服务端建立独立 PostgreSQL Repository 实现和显式 `TransactionContext`，并以 `domain.ts` 类型及 Workflow/Review/Export 状态语义为依据，补齐这些领域的版本历史、操作记录和归档读取。它暂不接入现有 Service Graph，也不修改 D1–I1 契约。现有 IndexedDB 工厂没有可直接复用的共享端口，因此 PG API 暂为服务端 Repository API，不能直接替换现有工厂。

## 后续要求

逐领域切换之前，必须另行定义最小业务端口/API 合同与错误映射 ADR，保持 Local Mode 实现和行为兼容。切换必须通过明确运行模式选择，禁止 Local/Cloud 静默双写。该事项不授权更改既有 Repository 契约。

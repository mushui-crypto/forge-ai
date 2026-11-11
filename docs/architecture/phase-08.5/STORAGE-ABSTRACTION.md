# 存储抽象与应用边界

本文区分：**当前已有能力**、**需要新增的能力**、**架构建议**、**待产品决策**。

## 当前已有能力

- Local：`src/infrastructure/repository/` 下按领域拆分的 IndexedDB Repository，供 Facade/Service Graph 和 Mock Runtime 使用；提供操作批次、Journal/Receipt、Project Lock、恢复及领域校验。
- Server：`server/src/persistence/postgres.ts` 暴露 PostgreSQL Repository Set、事务上下文和迁移；`server/src/persistence/domain-repositories.ts` 暴露 Workflow、Review、Export Repository。使用共享 Domain TS 类型，但签名/错误/事务模型与 Local 不同。
- HTTP API 目前仅有 health/system info 与 API 基础设施；没有业务 API → PG Service 的实际链路。

## 目标调用图

```text
React UI
  ├─ Local Mode → Local Facade → Local Application Service → Domain Port → IndexedDB Adapter
  └─ Server Mode → API Client → HTTP API → AuthN → Project Permission → Application Service
                                                → Domain Port → PostgreSQL Adapter
```

同一领域操作尽量共享应用用例与领域校验。因 Local 的现有 Facade 不全部是纯业务层，适配应渐进进行，避免为接云端而批量重构。

## Port 边界

新增的 Port 应为领域/用例特定的异步接口，例如 `WorkflowDefinitionPort.saveRevision()`、`WorkflowExecutionPort.commitTransition()`、`ReviewPort.commitDecision()`、`ExportPort.createFromVerifiedSnapshot()`。返回类型描述稳定领域结果及冲突/缺失/校验/权限错误，不返回 SQL Row、`QueryResultRow`、IndexedDB `AggregateRow`、`PoolClient` 或 `IDBTransaction`。

建议按能力组合接口，而非单一大接口：

- `ProjectPort` / `ProjectContextPort`
- `CanvasPort`
- `AssetPort` / `AssetVersionPort` / `MaterialMetadataPort`
- `TaskPort` / `TaskRunPort` / `AgentInvocationPort`
- `WorkflowDefinitionPort` / `WorkflowExecutionPort` / `WorkflowOperationPort`
- `ReviewPort` / `ReviewOperationPort`
- `ExportPort`
- `JournalPort` / `ReceiptPort`

这些是后续拟议名字，不代表已创建实现或已冻结签名。

## Transaction / Unit of Work

业务 Service 描述命令的原子范围，Composition Adapter 提供具体运行上下文：

- Server UoW 将涉及的 PG Repository 绑定到同一 PoolClient/事务；API 进程持有 PoolClient。
- Local UoW 保留现有 IndexedDB 事务 store 列表、跨 tab Project Lock、guard、receipt/journal 的语义。
- 外部调用（TokenBox、文件系统/对象存储、邮件）永远不宣称与数据库写入原子；使用 P08 已有 Journal/Receipt 思路分阶段恢复。
- 禁止把 `PgTransactionContext`、IDB transaction 或它们的联合类型传入 Domain Service。
- 如无跨 Repository 命令需求，不为每个 Repository 包装通用 TransactionManager；先以业务命令确定一组 Port 和一致性边界。

## Composition 选择

Service Graph/Composition Root 是唯一选择 Adapter 的位置。

- 前端只有显式 `local` 配置时才创建 IndexedDB graph；无登录也可以保持 Local Demo。
- 云端用例经 API Client 发往服务端，服务端从 Cookie Session 解析 Principal，再检查项目成员权限；浏览器不得传可信 `userId`。
- 不可在一次请求失败时自动切到本地或云端重试相同写入。
- `storageMode` 是执行时可信上下文，不可由单个 API body 覆盖。
- 端口/contract tests 逐领域运行相同合法与非法输入，允许 Adapter 专有的并发/存储失败测试另列。

## 最小迁移步骤

1. 记录当前 Local 行为和失败语义，先冻结 contract tests。
2. 选一个不会改变 UI 数据的只读用例定义 Port 试点。
3. 构建兼容 Local Adapter；当前 Facade 对外 API 不变。
4. 构建 Server Application Service 和 PG Adapter，统一使用相同领域规则。
5. 做 Project Scope/Permission 与审计后，只把一个 API/use case 暴露给 Server Mode。
6. 指标、回滚和模式隔离验证通过后再逐领域扩展。

## 尚待决策

共享 TypeScript Contract 的物理目录、是否建立工作区 package、Port 错误合同如何映射现有 `AsyncResult`，应在第一个试点 ADR 中再决定；当前没有必要大规模移动文件。

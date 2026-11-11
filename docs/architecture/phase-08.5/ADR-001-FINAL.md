# ADR-001 Final：Local 与 Server 持久化边界

状态：**推荐采纳；实施前由产品负责人确认本阶段决策** \
日期：2026-11-10

## 背景与现状

Local 侧已有 IndexedDB Repository、领域 Facade/Service Graph、异步结果合同、Project Lock、WriteBatch、Journal/Receipt 和 Mock Runtime。它们不是数据库无关的 CRUD：事务批次、锁、OperationRecovery 和错误合同具有明确浏览器语义。

Server 侧已有 PostgreSQL schema/迁移器、Repository set、事务上下文及 P08.5-A HTTP API。PG Repository 直接复用了 `src/infrastructure/repository/domain.ts` 的类型，但不是 `src/infrastructure/repository` 工厂的可替换实现，API 也未连接它们。见 [验收报告](ACCEPTANCE-REPORT.md)。

## 方案比较

| 方案 | 维护成本 | 扩展性 | 迁移风险 | 开发复杂度 |
|---|---|---|---|---|
| A. 窄领域 Port + 双 Adapter + Composition Root（推荐） | 初期适中；稳定后低，避免重复领域逻辑 | 高；可按领域逐步切 Local/Server | 低至中；现有 Local Graph 不动，以合同测试逐域迁移 | 中 |
| B. 立即把所有 Service Graph 改成通用 Repository/UoW | 初期和长期偏高；需要重写 Local API、交易边界和错误映射 | 中高，但通用接口容易丢失领域语义 | 高；影响 D1–I1 冻结行为和恢复机制 | 高 |
| C. Local 与 Server 保持两套完整领域 Service 实现 | 长期高；规则、验证和修复双份维护 | 中；隔离清楚但行为容易漂移 | 初期低，功能扩展时高 | 初期低、长期高 |

## 决策建议

选择 **方案 A 的渐进式形式**：

1. 共享 Domain Contract 与领域规则，不共享数据库类型或具体数据库 API。
2. 只为稳定的领域操作定义小而具体的 `ProjectPort`、`AssetPort`、`WorkflowPort`、`ReviewPort`、`ExportPort` 等应用端口；不能用 `Repository<T> { get/save/delete }` 抹掉每个领域的快照、状态机、Receipt 和归档语义。
3. Local Adapter 先保留现有工厂；以兼容 Facade/Adapter 实现端口，不改冻结 Repository API。Server Adapter 由 Server Composition Root 装配 PG Repository；先补齐 P08.5-B 的领域校验，再接 API。
4. Service Graph/Composition Root 根据明确的本地运行配置或已认证 Server Session 选择适配器。浏览器不得通过猜测 projectId、登录状态缓存或请求失败自动 fallback 访问另一模式。
5. 后端只能从服务端 Composition Root 获取 PG Repository；HTTP Controller → Auth/Permission → Application Service → Port/PG Adapter。业务 Service 看不到 SQL、PoolClient、IndexedDB transaction 或浏览器数据库句柄。
6. 一项业务命令只属于一个模式和一个持久化事务。事务上下文是不透明、适配器私有的生命周期；不得创建跨 IndexedDB 与 PostgreSQL 的统一 ACID 假象。`UnitOfWork` 可以共享“执行一组本地写入”的概念，但 Local 与 Server 的隔离、锁、回滚和故障语义必须分别写在合同中。

## 为什么不先统一全部 Repository Interface

现有 IndexedDB Repository 的接口围绕 `WriteBatch`、Receipt、OperationJournal、guard/lock、`AsyncResult` 等能力。PG 方法围绕 expected revision、PoolClient 和 SQL constraints。把签名强行统一会把数据库机制带进 Domain 或隐藏无法等价的恢复边界。端口应以用例命令和领域不变量为边界，逐个确定返回错误、幂等、事务原子范围和历史语义。

## 兼容与迁移约束

- 保持 `src/infrastructure/repository/*` 与当前 Local Service Graph 原样工作。
- 首个端口只在一个新 Server 用例接入时形成，先由当前 IndexedDB/PG 实现跑同一 contract tests。
- 同一个 project resource 必须有唯一 `storageMode`/owner 边界；不做双写，不自动合并。
- 暂不移动源文件、创建 workspace packages 或发布内部包。共享类型的物理位置在第一个实际跨端口实现后再确认。
- P08.5-B 的 Workflow/Review/Export 领域不变量缺口是 Server Adapter 可用于业务写入的前置修复项；不得用 Port 包装掩盖它们。

## 待产品确认

1. 默认新建项目存 Local 还是 Server（建议默认 Local，用户明确选择云端）。
2. Local→Server 是否支持一次性复制/导入（建议另行授权、先 dry-run，首版创建新 Cloud Project，不覆盖同 ID 云记录）。
3. 是否允许项目 Owner 后续转移，以及团队/审核专属角色是否需要首版支持。

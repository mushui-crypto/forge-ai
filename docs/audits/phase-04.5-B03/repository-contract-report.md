# Repository 契约实施报告

实现入口：`src/infrastructure/repository/index.ts`。所有结果遵循基础 `AsyncResult<T>` / `ContractError`，Repository 写入使用 DatabaseManager 的 readwrite 事务；每次 `add`、`put`、`delete` 和事务提交前都重新检查 Write Guard。无正确锁上下文、无已分配 ID、无 Journal 或收据/项目不匹配时拒绝写入。

| Repository | 聚合及实现读写 | 主要约束 |
|---|---|---|
| ProjectRepository | 项目/context/spec 的 `get/list/commit`；全局目录 `getDirectory/commitDirectory`；目录与项目创建收据查询 | 全局创建收据 `projectId: null`；新项目不能覆盖；全局目录 revision 与新项目条目受校验 |
| CanvasRepository | Document / Object `get/listDocuments/getObject/commit` | Object 归属文档和项目；revision 校验；引用 Asset/Version、Source 及素材引用；删除对象不删 Asset |
| AssetRepository | `get/list/findByCanvas/getReceipt/findReceipt/commit` | Specification 单独修改；Version 仅追加且不可变；V1.0 起始；恢复保留 Snapshot 并新建版本；素材、来源、Receipt 项目检查 |
| TaskRepository | `get/list/getRun/commit` | Task、Plan、Run 关联与快照；Run 可不关联 Workflow；状态转换、运行历史、Artifact 引用校验 |
| WorkflowRepository | Definition / Execution 查询、操作查询、`commit` | Definition revision 快照；执行必须关联同项目 TaskRun；单 Run 单活动 Execution；节点/运行状态和阶段记录校验 |
| ReviewRepository | Review / Action 查询、操作查询、`commit` | Review 必须关联同项目 TaskRun；可选 Workflow / NodeRun 归属验证；审批动作幂等且终态不可变 |
| OperationJournalRepository | `prepare/get/findByKey/listPending/advance` | 全局 / 项目作用域、目标实体、payloadHash、幂等冲突、状态推进及领域收据回查 |

## 命令提交协议

领域提交顺序由未来 Service 负责：分配 ID → 持锁准备 Journal → 使用期望聚合 revision 和收据提交 Repository → 验证权威收据 → 推进 Journal。Repository 不创建自己的 ID 规则、不在缺 Journal 时猜测补录，也不跨聚合冒充原子事务。重复相同操作返回原 revision；相同幂等键搭配不同命令输入或 payloadHash 拒绝。

目前 Repository 构造器要求注入 `DatabaseManager`、`WriteGuard`、有效 `LockContext`；Asset 和素材引用 Canvas 还要求 MaterialStorage。Repository 本身不负责申请锁、调用 ID 分配器、创建 Journal 或协调其他 Repository，这是 Service 层约定。测试以锁管理器建立上下文后执行。

## 接入边界

读写入口和类型均已落在新基础设施包中；没有接入旧页面、旧 localStorage 读取器或服务层。直接调用 Repository 的业务 UI 不是本阶段的验收目标。跨多个 Store 的写入只在一个 IndexedDB 事务内提交；Journal、其他聚合、素材 Pin 和领域状态之间的恢复仍需 B04 协调器。

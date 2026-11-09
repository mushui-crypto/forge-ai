# P04.5-B03 Repository Integration 实施报告

日期：2026-11-08。依据冻结契约 08–12 与 B01/B02 交付记录完成。本阶段只新增 v3 Repository 数据访问层和测试；未接入旧 UI、未迁移旧业务数据、未修改 localStorage 读取路径，也未启动 B04。

## 已实现

- v3 IndexedDB schema 与升级校验；既有 v2 Object Store 和记录在升级时保留。
- 七个领域 Repository：Project、Canvas、Asset、Task、Workflow、Review、Operation Journal。Repository 以冻结契约的聚合 `commit` + 查询接口实现，不把跨域编排塞进 Repository。
- 写入统一要求项目/全局锁上下文、B01 Write Guard、作用域验证、ID 注册表分配记录、预备 Journal、命令收据、幂等键 / payloadHash 和聚合 revision 校验。
- 正式素材引用检查器连接 B02 MaterialStorage 的 `journalCheck` 与 `referenceCheck`；无检查器、日志或项目锁时，pin / temporary cleanup 按失败关闭处理。
- `scripts/infrastructure-b03.test.mjs` 增加 10 个仓储集成自动化用例；`scripts/infrastructure-b03-browser.mjs` 增加六项独立 Chrome 检查。

## 七个 Repository 的验收结论

七个 Repository 均可通过正式 IndexedDB、ID Registry、Journal、收据与 Guard 读写。写入采用契约规定的单聚合批次，而非每个字段分别提供 CRUD 方法。测试覆盖项目创建/目录、Canvas 文档与对象、Asset 规范和版本、Task / 独立 TaskRun、Workflow Definition / Execution、Review / Action 及 Journal。

AssetVersion 只允许追加；尝试改变既有版本返回 `VERSION_IMMUTABLE`。规范变更与版本创建分开，恢复操作必须追加版本。TaskRun 可直接存储而不要求 WorkflowExecution；Workflow 执行必须属于同项目 TaskRun，且同一 TaskRun 至多一个活动执行。Review 关联同项目 TaskRun，Workflow / NodeRun 作为可选且会验证归属。

这表示 Repository 层可用，不表示 ProjectService、AssetService、TaskService、AgentService、WorkflowService 或 ReviewService 已接入；也不表示现有 UI 已读取或写入这些 Repository。

## 未改变的旧数据路径

- 未删除、改写或搬迁任何旧 localStorage Key 或旧业务记录。
- v2 → v3 升级只增加正式业务 Object Store / 索引，并保留已有 ID、素材、元数据、Pin Receipt、Command Receipt 和 Operation Journal 行。
- 没有用户数据迁移、自动初始化旧实体或真实 API 接入。

## 验收结论

本报告所列检查全部通过。跨 Repository 原子编排、Operation Recovery Service、旧 UI 切换和数据迁移尚未完成，属于后续阶段工作；不得据此宣称 P01–P04 已切换到统一数据源或已完成全阶段打通。

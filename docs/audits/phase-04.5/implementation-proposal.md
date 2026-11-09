# P04.5 实施与兼容方案（已批准）

## 审查结论

现有 `forge-demo-data-v1` 由 `App.tsx` 保存项目和资产；Version 内嵌在 Asset 中，版本状态可原地修改，版本 ID 只在 ArtifactReference 中通过 `assetId:number` 派生。Phase 03 是独立入口与组件内静态数据；Canvas 按项目分别保存对象数组，Task/WorkflowRun 则在 `forge-execution-v1`，Phase 04 的 ReviewRecord 保存在 WorkflowRun 快照。已有数据跨多个独立 key，localStorage 不提供跨 key 事务。

需求中的不可变版本、当前版本指针、规格快照、审核输出到原资产和旧版本兼容，需要改变资产与执行记录之间的核心契约，并让 P03 和主应用使用同一来源。用户已批准方案，并要求迁移前备份、执行快照及审核幂等。不能把 P03 静态版本自动冒充已有的正式版本。

## 已独立实施

- 在主应用增加稳定 ID `soulpact` 的演示项目；有效旧项目数据缺少该项目时追加，已有同 ID 或同名项目不覆盖。Ashfall 的项目和资产记录保持原值；损坏或未知格式仍走现有保护路径。
- SoulPact 新画布默认提供本地 Mock 角色参考及设定文本；现有画布记录优先，画布按项目独立保存。

## 拟议数据契约

1. 以独立的版本化 Asset 数据包保存正式 Asset、Specification、不可变 Version 与当前版本指针；Asset 包含 `projectId` 和可选 Canvas 来源。Specification 保存目标尺寸、格式、风格、用途、引擎、约束及参考 ID，Version 分别保存创建时规范快照与可选的实际文件元数据；未知实际信息保持未知。
2. 新 Version 使用稳定 ID 和唯一版本号，保存 parentVersionId、素材引用、备注、来源任务/WorkflowRun 和时间。恢复历史版本追加新版本并指向源版本；切换当前版本只更新当前指针。历史数据与素材引用不覆盖。
3. Canvas 保存 Asset 时传递 projectId、确定性的 document ID、object ID、可选 generation TaskRun；针对同一对象默认复用已关联资产，并显式支持创建独立资产。删除 Canvas Object 不删除资产。
4. Agent 创建任务时从当前项目和所选资产读取真实 Mock 上下文，快照关联资产 ID、规范 ID 和当前版本 ID；WorkflowRun 持有相同项目及输入引用。人工审核仍以 WorkflowRun/node run 为依据，批准后为目标 Asset 追加来源明确的新 Version。
5. 复用现有 Task/Run 和 Workflow Adapter，增加必要的字段与校验；P03 通过主应用数据访问层读取并写入所选资产，保留现有视觉。Workflow 的审核入口应导航到当前资产而非固定的 `?phase03=1` 静态演示。

## 迁移、失败与回滚

- 使用新版本 key，旧 `forge-demo-data-v1`、`forge-execution-v1`、`forge-phase04-v1` 和画布 key 保留原文；先只读校验、构造映射及引用，再完整验证新数据包，成功写入后才启用新读取路径。未知版本、重复 ID、无效引用或存储写入失败时不启用，保留原始值并显示恢复入口。
- 旧版本以原 Asset ID + 版本 number 派生稳定兼容 ID，保留旧来源/状态/图片；不猜测缺失的实际文件规格、规范历史或项目归属。原 ArtifactReference 的 ID 可通过映射解析。
- 多 key 写入不能保证原子性：写入前记录待处理的幂等操作 ID，成功后提交；重载时按项目与来源 ID 校验并恢复或提示，避免重复创建版本。未知/冲突状态暂停写入并允许导出原始记录。
- 回滚使用保留的旧 key 切回旧读取路径；新 key 保留供导出。切回时明确提示新版本中的后续修改不会自动回写旧结构，禁止静默合并或覆盖。需先验证回滚及新旧读取边界。

## 验证与实施顺序

先对迁移纯函数测试有效、损坏、未知版本、重复 ID 和写入失败；再接入规格与版本 UI、Canvas 来源、Agent/Workflow 输出。最后以独立浏览器档案运行 SoulPact 指定端到端流程、刷新及 Ashfall 隔离测试，并重跑现有测试、Lint、类型检查与构建。直到全部完成前，P04.5 保持未完成。

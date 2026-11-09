# 分阶段验收标准与测试方案

这是未来执行清单；本次审查未运行测试、未操作浏览器或 localStorage，也没有 SoulPact 新 E2E 证据。Mock 验收与未来真实 AI/游戏生产验收分开。

## Integration A：契约

- 静态/类型检查：Task 0..N Run，Run 0..N WorkflowExecution；Project ID 一致，历史未知字段可表达 unknown；CanvasObject、Asset、AssetVersion ID 独立。
- Version 追加不可变，当前指针与最新版本可不同；修改规范不产生 Version；版本记录目标规格快照和实际文件元数据分离。
- ReviewRecord 属于 Run，节点关联可选；批准的稳定幂等键、目标 Version 和 Action 有唯一关系；Task 和 Workflow 输入包含执行时 project/asset/spec/version/definition 快照。
- 验证老 TaskRun、Phase04 Definition/Run 与新契约的映射；不按名称推断项目或来源。

## Integration B：存储与迁移

- 对新建/旧版/损坏/未来 schema、空值、重复 ID、数字/字符串 ID 碰撞、重复版本号、跨项目和悬空引用分别测试，未知格式停止并保留原文。
- 模拟配额、权限、写入中断、页面刷新、同源 key 增删与两个标签并发；确认快照完整、原始 key 原文不变、冲突可见、重复恢复不产生重复数据。
- 浏览器中实际执行 dry run → 备份 → 启用新读源 → 产生新数据 → 回滚读取 → 再次读取；核对新旧 key 不被覆盖，明确新侧修改仍保留且不会静默回写。内存替身测试不替代此项。
- 验证旧 Phase04 无归属历史只读、旧画布按项目恢复、Ashfall 项目与资产逐字段保留；核对迁移记录和可下载的备份。

## Integration C：Service

- ProjectService 解析 ProjectContext；AssetService 创建 Asset 和初始版本、规范更新不产生版本、比较所选版本、恢复追加并保留历史；单个 CanvasObject 默认复用资产，明确独立创建则可得到不同 ID。
- 运行计划确认、拒绝、暂停、取消、失败、重试：取消终态不能复活，失败重试有新 Run，直接执行无 Workflow；Workflow 定义与运行快照互不覆盖。
- 同一 Review 的批准重复提交/刷新/并发只产生一个 Version；篡改 project/run/node、退回状态、审核 ID 与产物不匹配均拒绝。注入执行库写成/资产写失败及反向故障，重放结果一致，保留失败前成果。
- AgentTask 与 WorkflowExecution 保存创建时项目、资产、规范、版本和工作流定义快照；后续编辑不改变历史。

## Integration D：页面与跨阶段

逐页检查项目创建/切换/上下文、Canvas 图片和文本/选择/生成/保存/回源、P03 规格编辑保存与刷新、版本历史和三种对比视图、Agent 任务计划/确认、Workflow 编辑/运行/人工审核/历史、资产来源和状态通知。键盘操作、关键焦点和窄屏不能因接入退化。截图和断言必须对真实 Mock 记录的 ID/值进行核对。

## Integration E：SoulPact 全链路

1. 进入 SoulPact，核对其 ID、上下文、Canvas 和资产；以 Ashfall 验证隔离。
2. 在画布使用角色参考和设定，启动 Mock Task/Run，保存结果为「暗影剑士」Asset，验证 document/object/task/run 来源及初始 Version。
3. 修改并保存风格、目标尺寸、格式、约束；刷新验证规范与实际元数据不混同。
4. 追加 V1.1、V1.2、V1.3；比较实际记录的两个素材，切换 current，恢复历史生成新 Version，核对旧版本与快照未改变。
5. 创建 Agent Task 并检查 SoulPact 上下文及所选 Asset/Spec/Version 快照；用户确认后创建 Run。
6. 测一次无需 Workflow 的直接 Run；另选 Character Concept Design 建 WorkflowExecution，核对 definition revision、依赖、节点状态及 Run 关系。
7. Human Review 添加意见，测试退回/继续和批准，重复批准与中断重放；输出追加到同一正式 Asset 并关联 Task/Run/Review。
8. 查看 Execution History，刷新后检查全部关系、旧 Version、Ashfall 数据及状态。提供屏幕截图、各 ID 的断言、测试日志和明确的 Mock 标识。

## 回归与交付

执行现有 `npm test`、`npm run test:browser`、`npm run test:browser:p05`、针对当前验收维护的浏览器流程、类型检查、Lint、Production Build；测试应断言业务效果而非只检查页面出现。旧 `test:browser:phase-02-04` 中针对 P03 no-op 的负向断言在功能接入后须替换为真实持久化行为测试，并保留变更理由，不能为了通过而跳过。记录通过、失败、未测试和不适用数量。

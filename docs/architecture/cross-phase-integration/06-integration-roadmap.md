# 渐进式整合路线

本路线是 Mock 实施建议，不改变 ADR-001 和已批准的 P04.5 约束；不要求一次性重写 P01–P04。依赖顺序 A → B → C → D → E，B 的纯校验可与 A 契约评审并行；每一步可停止和回退。

| 阶段 | 产出与范围 | 出口门禁 |
|---|---|---|
| Integration A：统一契约 | 确认 Project/Canvas/Asset/Spec/Version、现有 Task/TaskRun、可选 Workflow 和 Review 字段、状态、ID、快照与 Mock 标签；保留 legacy adapter。 | 来源、当前指针、不可变版本、审批幂等、历史 unknown 与迁移规则可验证；不另建第二套 Task/Run。 |
| Integration B：Repository | 在现有 prototype 上建立域读写接口，先 dry run；版本化、完整快照、校验、旧格式只读、失败与冲突提示、读取切换及回滚。 | 旧值逐字保留、未知格式暂停；数字/字符串 ID 碰撞检测；故障注入及实际浏览器重启、回退验证通过。 |
| Integration C：Service | 先实现 Asset/Task/Review 的命令规则，再接 Project/Canvas/Agent/Workflow；定义跨 key 的 journal/回执、幂等键、并发行为与恢复。 | 同一 Review 重放不会生成第二版本；不同项目引用拒绝；不以 UI 重试掩盖部分写入。 |
| Integration D：页面接入 | 按 Project → Canvas → Asset/Specification/Version → Agent → Workflow/Review 顺序替换数据访问；保留既有视觉和高级编辑器。 | 每次只替换一个权威读写源；旧页面/路由、旧项目和 Mock 标识保持；工作区直接执行无需 Workflow。 |
| Integration E：验收 | 以 SoulPact 执行六条流程，Ashfall 做旧数据和项目隔离；刷新、错误注入、回滚及既有回归。 | [验收标准](./07-acceptance-criteria.md) 全部满足，提供可复现测试和截图；否则明确未完成。 |

## 六条业务流程（目标；均为 Mock）

**A Project：** 创建 Project → 更新 ProjectContext / 最小 GameSpecification → 校验并保存 → 其他模块按项目 ID 读取；Task 创建、Run 执行分别快照当时输入。

**B Canvas → Asset：** 在项目 Canvas 使用参考图/文本创建结果 → Task/Run 记录 Mock 结果及 object ID → 保存时创建或关联独立 Asset → 创建规范和初始版本 → 同一 object 默认幂等，显式独立副本允许新 Asset；删除画布对象保留资产。

**C Asset Version：** 修改规范只保存规范 revision → 选定来源 Version 创建新不可变版本并记录规范快照/文件引用 → 比较所选两个真实 Mock Version → 恢复旧版追加新 Version → 可独立选择 current pointer，旧记录不变。

**D Agent Task：** 以自然语言或画布对象提交目标 → AgentService 读取当前 ProjectContext、所选 Asset/Specification/Version → 创建共享 Task、Plan 和可审查信息 → 用户确认或取消。

**E Agent Execution：** 确认后建立 Run 与执行快照 → Mock Tool / Skill / Model Invocation；简单路径直接运行，复杂依赖/审批路径才附加 WorkflowExecution 和固定 Definition snapshot → 状态、日志、产物通过 Service 关联 Run。真实调用属于未来受控 Adapter，不能以 Mock 替代。

**F Review & Output：** 关联 Run 及可选 Workflow NodeRun 的 ReviewRecord → Action 记录批准/退回与备注 → 批准以稳定幂等键创建目标 Asset 的新 Version → 完成回执与来源 Run 可回查；中途失败保留已有成果，重放不重复。

迁移阶段不执行真实模型请求、后端或数据库接入。V1.0 的真实生产闭环另按 Notion 路线图验证，不得以本 Mock 验收替代。

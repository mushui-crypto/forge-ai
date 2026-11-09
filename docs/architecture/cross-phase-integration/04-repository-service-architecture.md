# Repository / Service 分层方案

这是单应用、前端 Mock 的渐进方案；不要求一个 Key 包含所有域，也不把 localStorage 包装成具备数据库事务能力的系统。

```mermaid
flowchart TD
 UI[App / Canvas / Asset / Agent / Workflow UI] --> S[应用服务]
 S --> PR[Project Repository]
 S --> CR[Canvas Repository]
 S --> AR[Asset Repository]
 S --> TR[Task / Run Repository]
 S --> WR[Workflow Repository]
 S --> RR[Review Repository]
 PR --> Store[LocalStorage Adapter + 版本校验]
 CR --> Store
 AR --> Store
 TR --> Store
 WR --> Store
 RR --> Store
 S --> RT[Mock Runtime / 将来受控 Adapter]
```

| 接口 | Repository：数据访问和约束 | Service：业务命令 |
|---|---|---|
| ProjectRepository | 读写项目、Context、GameSpecification 和修订号 | ProjectService 创建/编辑、跨项目引用验证 |
| CanvasRepository | 按 document/project 加载、保存对象与引用、版本冲突检测 | CanvasService 选择对象、构建来源、处理删除与 Asset 引用关系 |
| AssetRepository / SpecificationRepository / VersionRepository | 可由同一个 asset 数据包实现三个接口；按 ID 读取、校验、不可变追加及当前指针 | AssetService 创建资产、更新规范、追加/比较/恢复版本及维护来源 |
| TaskRepository / RunRepository | 可复用 `forge-execution-v1` 结构及适配器，保留 TaskRun 与历史 ID | TaskService 创建、计划、确认、重试并验证状态；AgentService 构造上下文快照和选择 Mock 能力 |
| WorkflowRepository | 存 Definition revision、Execution、NodeRun/快照；保留 Phase 04 只读历史适配 | WorkflowService 以 Run 为父启动可选执行、同步状态、恢复；独立 UI 入口也创建或关联 Task/Run |
| ReviewRepository | 存 ReviewRecord 与不可变 ApprovalAction | ReviewService 在确认权限/项目/待审节点后，以幂等键批准或退回并请求产物提交 |

页面只拿投影与命令，不调用 localStorage；Repository 不做 UI 状态决策；Service 不知道具体数据库驱动。`src/assets/repository.ts` 的当前 `putSpecification/createAsset/appendVersion` 同时承担规则和持久化辅助，适合提取/复用，不应简单认定分层已完成。

## 持久化、跨域一致性与回滚

- 保留旧 key 原始值并先验证、备份，再生成新版本 key；未知 schema、重复 ID、悬空引用或无法确认项目的记录保持只读并报错，不能猜测。
- 每个域有 schemaVersion、revision、稳定 ID 和明确的失败结果；localStorage 的 `getItem` 后 `setItem` 并非原子 CAS，跨标签页必须另定单写者/锁、冲突检测与恢复策略。未来数据库可在 Adapter 下替换，不假定当前有事务。
- 审批与新资产版本跨 `execution` 和 `asset` key 时，先持久化具唯一 command/review ID 的待提交记录，再幂等追加版本并记录完成回执；刷新后根据回执重放或呈现可恢复状态。禁止仅凭一个布尔标记推断另一个 key 已成功。应验证跨标签页并发，不能承诺没有竞争窗口。
- 回滚前验证旧读取源与备份，保留新 key 及回滚后新增记录，明确提示新修改不自动回写旧数据；不能以旧快照覆盖现有用户数据。先完成浏览器实际切换和失败注入验收。
- 迁移快照范围与保密/体积策略需确认；当前原型复制同源全部 localStorage，不一定都是本产品数据，不能直接推广。

## 适配顺序

先抽离读写和验证、保留页面投影；再将 P03 的规范与 Version 指向 AssetService；再接 Canvas 来源、Agent 的 Context Snapshot、Workflow 和 Review。旧 Phase 04 定义与未知归属 Run 只读保留；不要用新 Workspace 重新实现一套 Task/Run。真实 Provider、工具沙箱与生产数据库为后续替换边界，不属于本次审查或本阶段 Mock 实施。

# P09 D4-01 / D4-02 创作入口交付与契约影响

## 实现范围

| 验收项 | 当前结果 |
| --- | --- |
| A 默认项目 | Server Mode 登录后查询可访问项目。列表为空时通过认证与 CSRF 保护的 POST 命令创建项目、Owner 成员关系、项目上下文和空白 Canvas。事务内按用户串行，重复进入保留原项目。改名沿用项目 revision 更新。删除沿用所有权历史、对象和上传保护及外键；成功删除默认项目时，在同一事务内创建新 ID。归档待批准。 |
| B 首页 | 登录后的常规入口为首页，邀请链接继续使用成员流程。两个新建项目入口共享弹窗和写入命令；创建后留在首页并选中新项目。最近创作混排项目与真实资产，项目活动取项目、画布、资产、任务及 Workflow 执行的既有时间。进入项目后才展示项目工具。 |
| C Game Director | 全局一级入口提供现有项目级 Task、TaskRun 和 Invocation 记录及控制。首页显示创作输入和项目选择器，发送暂停。 |
| D 多项目隔离 | 全局资产库通过现有项目授权逐项目分页读取；点开记录进入来源项目，编辑沿用角色权限。现有任务隔离继续由服务端授权、复合键和上下文快照保护。Conversation 隔离等待契约批准。 |
| E 积分和执行 | 现有计划人工确认及 Provider 路径继续生效。TokenBox Invocation 的 usage 与模型操作去重仍可查询。平台积分预留、扣费、余额与追问续跑尚无实现。 |

## 改动面

- `server/src/api/router.ts`、`server/src/modules/membership/service.ts`：新增 `POST /api/v1/projects/default`，返回当前可访问的项目列表。现有项目列表新增 `lastActivityAt`。默认项目来源使用现有项目级 CommandReceipt，便于改名后识别，并随项目按既有级联规则处理。
- `server/src/api/business-router.ts`、`server/src/modules/server-mode/service.ts`、`server/src/persistence/postgres.ts`：现有资产列表增加 `paged=true` 模式，按项目及 Asset ID 游标分页，返回 `assets` 和 `nextCursor`。排序和归并使用既有资产记录的 `updatedAt`。旧调用沿用旧返回形状和上限。
- `src/server-mode/CreationHome.tsx`、`src/server-mode/ServerModeWorkspace.tsx`、`src/server-mode/server-mode.css`：首页、项目选择、资产入口和任务入口。当前项目按用户保存在 sessionStorage，失效时清除工作区并重新选择可访问项目。Local Mode 保留原来的路由与数据。
- `scripts/p09-d4-project-entry.test.mjs`、`scripts/p085-c4-browser.mjs`、`scripts/p085-d-browser.mjs`、`scripts/p09-e1a-browser.mjs`：新增默认项目与分页服务测试，并让已有 Chrome 回归从登录首页进入测试项。

持久化复用 Project、ProjectContext、Membership、CanvasDocument、Asset、Task、TaskRun、Invocation 和 CommandReceipt；本次无表结构迁移。项目与资产的聚合为读取投影。

## 待批准的最小方案

| 冲突 | 影响 | 最小方案 |
| --- | --- | --- |
| Project 无归档状态，删除保护要求有所有权转移历史的项目走归档 | 项目枚举、权限、正在运行的 Worker、项目恢复和来源导航 | 审批 Project 生命周期扩展，定义 Owner/Revision、只读与恢复策略。先补统一授权和 Worker 规则，再实现归档动作及当前工作区回退。保留历史与存储保护。 |
| PostgreSQL 与 Repository 无 Conversation/Message 或 Task 归属关系。Local 画布临时消息为组件状态 | 首页原子提交、对话恢复、全局历史分组、画布右栏与追问 | 审批唯一项目作用域 Conversation/Message 持久化及 Task 关联，复用现有 Task/TaskRun。以项目、会话主体、幂等键与输入摘要约束首次提交，项目、Prompt 和初始正文进入同一持久事务，之后由既有持久队列衔接。历史任务保持原有身份。 |
| 既有 Agent Plan 只能由 awaiting_confirmation 经显式确认入队。计划校验期待可执行工具步骤 | 直接执行、追问后继续当前任务、现有人工确认回归 | 审批新的显式执行授权语义。把首页发送的授权与持久化命令绑定；复用计划校验和队列，保留旧入口的人工确认。定义可恢复的澄清状态和工作项，继续以同一项目和任务身份处理。 |
| Provider 记录用量与不确定结果，项目资源配额有其他用途；无积分账本和首笔调用前余额授权 | 真实扣费、失败结算、执行中余额、幂等退款与重试 | 确认价格来源和计费规则。批准在 Provider 侧按 Invocation 幂等登记预留及结算，通过 TaskRun 归集，由实际使用量与有效结果结转。未决调用保留待核对状态。 |

P09 已有 Workflow 执行、输出保存与媒体门禁保持原有语义。D4-03、D4-04 留在后续范围。

## Notion 同步建议

- P09 Roadmap：D4-01 标记「部分完成，待产品验收」，归档单列「待契约批准」。
- P09 Roadmap：D4-02 标记「入口和任务记录已实现，发送与对话执行阻塞」。
- 更新验收矩阵 A–E，将已有 Task/Invocation 回归与未执行的 Conversation、真实积分验收分别记录。
- 将项目生命周期、Conversation/Task 关联、直接执行授权与积分结算加入决策记录。D4-03 / D4-04 状态维持原规划。

## 回归结果

- 2026-11-14：全量 Node 串行测试 619 项，617 通过，2 项因运行环境缺少经验证的媒体解码隔离而跳过。默认并发执行曾出现既有 Agent 跨项目测试的 Run 在断言时仍为 pending。单独复跑与全量串行均通过，未放宽权限断言。
- Chrome：C4 首页、两种创建入口、项目搜索、键盘与窄屏、混合最近创作、资产来源导航、Canvas 保存及角色隔离通过。D 既有 TaskRun 运行、暂停恢复、取消和 Viewer 拒绝通过。P09 E1A 文本导出、幂等、下载及权限撤销全 8 项通过。
- 新 Conversation 和真实积分验收尚未执行。平台计费服务及直接执行契约待批准。

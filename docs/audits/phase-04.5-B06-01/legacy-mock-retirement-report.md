# 旧 Mock 退役状态

旧模块 `src/assets/repository.ts`、`src/agent/mock.ts`、`src/execution/storage.ts`、`src/phase04/model.ts` 已标为 deprecated；新 Service Access、Seed 和 Reset 不依赖这些业务模块。旧 UI 的 App、Canvas、Agent Hook 和 Phase04 仍依赖并写旧业务状态，所以运行时写路径尚未退役，不能宣称已完成。保留布局、组件、画布交互、Token 和静态素材。

新旧数据源物理分离，本次没有一个操作向两者双写；但旧页面和开发 Seed 可分别创建同名项目，不能认为它们共享权威身份。完成逐模块页面切换前不得让用户误以为两边已同步。不能以本次标注代替实际退役验收。

旧 Key：`forge-demo-data-v1`、`forge-current-project`、`forge-home-drafts`、`forge-agent-tasks-v1`、`forge-execution-v1`、`forge-phase04-v1`、`forge-canvas-v1-*` 和 `forge-workflow-*`。旧资产迁移快照和源模式 Key 未纳入 Reset 白名单，保留原值。

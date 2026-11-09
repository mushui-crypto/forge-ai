# 回归测试

- `npm test`：99 项通过，0 失败、0 跳过；其中 Project 测试覆盖 Service 恢复、revision、幂等、52 项分页和 ViewModel。
- `npm run typecheck`、`npm run lint`、`npm run build`：通过；主 JS 490.91 kB，无 500 kB 告警。
- `npm run test:browser:project`、`npm run test:browser:project-empty` 和 production preview 空项目场景通过。
- `npm run test:browser`：通过，计划、画布、撤销/重做、焦点与旧存储保护仍可用。
- `npm run test:browser:p05`：通过，Workflow 编辑、项目隔离、审核与旧 Agent/Canvas 回归保留。
- `npm run test:browser:p045-b04`、`npm run test:browser:p045-b06-01`：通过。
- Phase 02–04 旧浏览器审计在 `/tmp` 独立副本中运行，使用正式 Seed 项目和 Service 返回的 ID 作为夹具，18 项通过，0 失败；截图与 JSON 均未覆盖仓库中的原审计文件。

旧 Agent / P05 浏览器脚本的初始化夹具由硬编码旧 Project ID 改为调用正式 Seed/ProjectService 并使用返回的 ID；原有画布、Agent、Workflow、审核、隔离及坏数据断言未降低。原脚本在不初始化新数据库时曾在进入工作区前超时；该失败已定位并以新数据源夹具重跑。

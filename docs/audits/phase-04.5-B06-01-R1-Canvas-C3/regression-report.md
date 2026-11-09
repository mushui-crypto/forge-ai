# 回归报告

- `npm test`：120 项通过，0 失败，0 跳过。
- `npm run typecheck`、`npm run lint`、`npm run build`：通过。最大 JS 490.43 kB，无 500 kB 告警。
- `npm run test:browser`：C1 Agent 正式任务、重复提交、刷新与隔离通过。
- C3、C3 revision 冲突、C2 素材、C2-R1 恢复/故障、Project、B04 服务浏览器测试：通过。
- 新增自动化测试直接调用正式 Service：保护 Task 引用对象不被 Canvas.apply 删除、正式来源保留、图层排序与刷新、revision 冲突。

历史 `scripts/phase-02-04-audit.mjs` 按旧 Canvas localStorage 格式编写，本轮未删除或修改，也未将其结果标作新服务验收。未验证所有旧 Asset UI 与正式 Asset 的统一展示。

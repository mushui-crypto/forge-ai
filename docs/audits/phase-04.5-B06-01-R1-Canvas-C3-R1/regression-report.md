# 工程和回归结果

- `npm test` 与 `npm run test`：各自通过 125 / 125，0 失败、0 跳过。
- `npm run typecheck`、`npm run lint`、`npm run build`：全部通过；生产构建主 JS 最大 chunk 约 490.43 kB，低于 500 kB 告警阈值。
- `node scripts/canvas-c3-r1.test.mjs`：5 项通过，覆盖引用、历史版本、幂等冲突、提交前后中断、重开恢复、修改保留、锁拒绝、隔离及 Asset 保留。
- 独立 Chrome：C3-R1、C3、C2 套件通过；另执行 `p045-r1-browser.mjs`，新 Service / 项目隔离回归通过。

没有删除或跳过原有测试。曾在开发中观察到 C3 旧浏览器脚本因所有任务都新增对象而失败；已按原有交互区分任务关联和生成模式，未更改其断言，重跑通过。

# I1 工程回归

日期 2026-11-09。

| 命令 | 结果 |
|---|---|
| npm test | PASS 168/168，0 skipped |
| npm run test | PASS 168/168，0 skipped |
| npm run typecheck | PASS |
| npm run lint | PASS |
| npm run build | PASS，主 JS 430.96 kB，gzip 135.12 kB |
| npm run test:browser:i1 | PASS |
| npm run test:browser:d1/e1/f1/g1/h1（分别运行） | 全部 PASS |
| npm run test:browser | PASS，正式 Agent UI + Canvas C3-R1 |

新增一条自动化覆盖独立 TaskRun 审批输出来源，测试总数从 167 增至 168，未删除/跳过旧测试或放宽业务断言。

## 首次失败和处理

- 新链路独立审批暴露 undefined Workflow 字段的真实业务错误，最小修复并新增回归。
- 新 I1 脚本最初误用不存在的 .asset-workspace 选择器，核对实际 section[aria-label=资产管理] 后修正，完整重跑通过。
- 并发 Chrome 回归的 H1 键盘焦点检查失败，G1 后台标签截图请求停滞：脚本现截图前 bringToFront，键盘前激活目标页并清除旧焦点；G1/H1 完整重跑通过。
- Canvas 脚本等待“正式任务已完成”只匹配 3.5 秒 toast，在并发运行中曾超时。现等待持续显示的任务 role=status 中“正式任务”与“已完成”，仍检查正式关联及重复恢复。增加失败时 DOM/截图诊断。单独及 npm run test:browser 完整重跑通过；未跳过失败场景。

不将首次失败隐藏为最终零失败；上述最终 PASS 为修复后完整运行结果。

## 最终门禁复跑

2026-11-09 再次执行 `npm test`、`npm run test`（均 168/168，0 skipped）、`npm run typecheck`、`npm run lint`、`npm run build`、`git diff --check`，全部通过。再顺序执行 `npm run test:browser:i1` 和 `npm run test:browser`，均通过。生产构建最大主 JS chunk 430.96 kB（gzip 135.12 kB）。

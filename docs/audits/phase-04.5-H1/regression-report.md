# H1 最终工程回归

2026-11-09。

| 命令 | 结果 |
|---|---|
| npm test | PASS 167/167，0 skipped |
| npm run test | PASS 167/167，0 skipped |
| npm run typecheck | PASS |
| npm run lint | PASS |
| npm run build | PASS，主 JS 430.85 kB，gzip 135.11 kB |
| npm run test:browser:h1 | PASS A–N + 异常/升级/双标签/窄屏/键盘 |
| npm run test:browser:d1 | PASS |
| npm run test:browser:e1 | PASS |
| npm run test:browser:f1 | 首次失败已定位修复，重跑 PASS |
| npm run test:browser:g1 | PASS（H1 O） |

F1 首次在并发全量运行时，刷新后的等待条件只检查导航文字 Workflow Studio；该文字早于懒加载工作台出现，导致 Executions 控件尚未挂载时点击失败。脚本现在等待实际 .p4-tabs 中可用的 Executions 控件。未降低断言、删除或跳过场景，修复后完整重跑通过。

H1 专项自动化 11 tests；真实浏览器与模拟测试明确区分。没有将旧 Phase 02–04 localStorage 夹具当作正式系统回归结果。

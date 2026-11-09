# E1 工程回归

- `npm run test`：153 passed，0 failed，0 skipped。
- `npm run typecheck`：通过。
- `npm run lint`：通过。
- `npm run build`：通过；Vite 最大 JavaScript chunk 479.60 kB，低于 500 kB 告警阈值。
- `npm run test:browser:e1`：真实 Chrome 独立临时 Profile 通过。
- `npm run test:browser`：正式 Agent UI 与 Canvas C3-R1 故障恢复真实 Chrome 通过。
- `npm run test:browser:project`：通过。
- `node scripts/canvas-c3-browser.mjs`：通过，验证 Canvas 刷新 / 浏览器重启、Agent Task 与正式结果对象。
- `node scripts/canvas-c3-r2-browser.mjs`：通过。

测试期间最初旧 `agent-browser.mjs` 仍断言已删除的“生成模拟计划”按钮，按当前 UI / Service 契约将其改为正式 E1 Agent + Canvas Agent 回归入口。没有跳过或弱化断言；新测试实际断言正式 Service 记录、刷新恢复、项目隔离和幂等行为。

# 回归报告

- `npm test`：96 通过，0 失败，0 跳过；新增 R1 测试使用 fake-indexeddb。
- `npm run typecheck`、`npm run lint`、`npm run build`：通过；主 JS 481.85 kB，无 500 kB 告警。
- 隔离 Chrome：`node scripts/p045-r1-browser.mjs`、`npm run test:browser:p045-b04`、`npm run test:browser` 通过，见浏览器报告。
- 自动化运行未修改旧测试预期。没有测试当前用户浏览器的数据清除或迁移。

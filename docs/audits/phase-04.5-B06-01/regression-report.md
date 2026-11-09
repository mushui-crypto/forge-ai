# 回归与质量检查

- `npm test`：95 项通过，0 失败、0 跳过，其中 B06-01 自动化 3 项。
- `npm run typecheck`、`npm run lint`、`npm run build`：通过。生产主 JS 481.85 kB，Service 按需加载，无 500 kB 告警。
- `node scripts/p045-b06-01-browser.mjs`、`npm run test:browser`、`npm run test:browser:p045-b04`：通过。
- 真实 Chrome 验证 ServiceProvider 注入及 IDB / Web Locks；Node 单元测试使用 fake-indexeddb，二者不能混同。开发构建和生产保护分别检查，不使用真实 API。
- 一次并行运行 Vite build 与浏览器脚本导致开发模块加载失败；构建完成后独立重跑浏览器脚本通过。未修改断言或跳过失败。

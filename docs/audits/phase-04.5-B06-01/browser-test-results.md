# 浏览器测试结果

`node scripts/p045-b06-01-browser.mjs` 使用独立临时 Chrome 配置和独立数据库：Provider 实际注入、全新初始化与并发单例、SoulPact 重复 Seed、Ashfall 独立项目和跨项目资产拒绝、旧 Key 白名单清理且保留其他 Key 和新数据库、Reset 后重放 Seed、刷新后恢复项目和资产，均通过。Seed 使用 Mock 文本素材。

`npm run test:browser` 旧 UI 回归通过；`npm run test:browser:p045-b04` 服务恢复浏览器回归通过。测试均为隔离配置；没有对用户浏览器执行 Reset。未验证其他浏览器、旧页面切换到新数据源或数据库逐出后的备份恢复。

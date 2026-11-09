# 浏览器测试

`node scripts/p045-r1-browser.mjs` 使用独立临时 Chrome 配置和隔离 IndexedDB：Provider 注入、SoulPact/Ashfall Seed、Canvas Facade 创建/相同键重试、刷新后同一对象及重放、跨项目资产拒绝、旧 Key 白名单 Reset 不影响新数据库，均通过。该测试直接调用 Facade，不加载产品页面，不证明页面已接入或旧写入已停止。

`npm run test:browser:p045-b04` 通过，覆盖隔离 Chrome 中 Service / Journal 流程和跨标签 Web Lock 争用；`npm run test:browser` 通过，覆盖旧 UI 原有操作。旧 UI 测试通过反而证明旧交互仍在运行，不能作为旧业务层已删除的证据。

R1 浏览器脚本首次与另一 Vite 浏览器脚本并行运行时模块加载失败；两个脚本停止后顺序重跑通过。未修改断言来掩盖失败。

# 真实 Chrome 测试

独立临时 Chrome 配置和隔离浏览器数据库；没有访问用户浏览器数据或真实模型 API。

- `npm run test:browser:project`：实际产品页面初始化、正式 Seed SoulPact / Ashfall、不同 ID、项目创建、双击防重、名称/描述/风格编辑、revision、刷新、项目切换、同名项目独立、旧项目 Key 不读取/不写入均通过。
- 同一脚本使用第二个真实标签页更新项目，首标签保存得到 revision 冲突；表单内容保留，重新读取入口可用。模拟 Service 返回错误与 Promise 拒绝均保留输入；模拟 IndexedDB 不可用显示错误；模拟 UI preference 写入失败显示提醒。
- 在 1440 和 1280 宽度检查项目页面和主要操作；截图由 `FORGE_PROJECT_SCREENSHOT_DIR` 可选输出，项目卡和 Context 采用原有样式。
- `npm run test:browser:project-empty`：全新空工作区初始化、创建首个项目、刷新恢复通过。`FORGE_PROJECT_PREVIEW=1 node scripts/p045-project-empty-browser.mjs` 在 production build 的 Vite preview 中同样通过，并验证开发 Reset 页面不可访问。
- 真实浏览器注入的旧项目 Key 保持原值，其他应用 Key 保持原值。页面测试的存储访问记录确认冷启动 Projects / Context 未读取旧业务 Key。

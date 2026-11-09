# 独立 Chrome 测试

`node scripts/canvas-c3-r1-browser.mjs`：通过。以临时独立 Chrome Profile、真实 IndexedDB/Web Locks 和真实页面操作验证 SoulPact 中对象创建、Agent Mock 任务、AssetVersion 引用；在浏览器注入 Canvas IndexedDB 写入失败，确认资产提交及待恢复日志后刷新，自动恢复引用；重复恢复检查对象、版本和引用不增加；Ashfall 无法读取 SoulPact 资产。截图：

- [关联成功](01-agent-linked.png)
- [注入故障后的待恢复状态](02-pending-recovery.png)
- [刷新恢复](03-recovered.png)
- [项目隔离](04-isolation.png)

`node scripts/canvas-c3-browser.mjs`：通过，覆盖真实页面创建任务、生成独立结果、Canvas 交互、Undo / Redo、刷新、素材与旧 Key 隔离。

`node scripts/canvas-c2-browser.mjs`：通过，覆盖上传、刷新、共享素材、替换、删除对象、隔离及暂存操作恢复。

锁拒绝测试为 fake-indexeddb / 模拟锁自动化测试，并非本轮真实 Chrome 锁失效注入；真实 Chrome 的测试覆盖的是使用浏览器 Web Locks 的正常和故障恢复路径。

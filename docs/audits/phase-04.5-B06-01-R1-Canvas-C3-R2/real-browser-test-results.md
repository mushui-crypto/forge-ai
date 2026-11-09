# 独立 Chrome 验收

使用 `scripts/canvas-c3-r2-browser.mjs` 创建临时独立 Chrome Profile、真实 IndexedDB 和 `navigator.locks`。结果：A–H 全部通过。

- A：创建并删除无任务对象，刷新后不存在。
- B：完成 Canvas Agent Run 并创建正式 Asset/AssetVersion；删除来源对象后检查 Task、成功 Run、创建快照和资产版本仍存在。
- C：分别建立 pending、running、awaiting_approval Run，删除均被拒绝；任务/Run 状态保留。
- D：Run failed 后删除来源对象，历史仍存在。
- E：模拟 Agent 输出 Canvas 提交失败，删除原来源对象后恢复两次；原对象不复活，结果对象只出现一次，资产和版本不增加。
- F：资产提交/任务未终结时由恢复返回明确状态；人工保留操作只允许失败/取消 Run，不改写 Run 状态。
- G：分别在 SoulPact / Ashfall 建立并删除对象，跨项目 Document 访问拒绝。
- H：真实两标签使用同一 `navigator.locks` 项目锁；第二标签请求在持有期间超时，callback 写次数为 0。锁释放后再次获取成功，并继续以原 operationId 恢复原 Asset / Canvas 关联。

截图：

- [删除及历史留存](01-deletion-history.png)
- [刷新后检查](02-refresh.png)
- [真实 Web Lock 超时与恢复](03-lock-retry.png)

额外通过 `canvas-c3-r1-browser.mjs`（C1/R1 关联、写入故障、刷新恢复、重复重放、项目隔离）、`canvas-c3-browser.mjs`（生成结果、Undo/Redo、重启）、`canvas-c2-browser.mjs`（素材恢复与隔离）、`npm run test:browser`（Agent UI 重复提交、刷新、项目隔离、弹窗焦点与旧数据保护）。这些套件都在独立临时浏览器上下文运行。

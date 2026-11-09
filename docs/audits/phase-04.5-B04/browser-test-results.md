# B04 独立 Chrome 测试结果

日期：2026-11-08。命令：`npm run test:browser:p045-b04`。环境：Google Chrome 157.0.8103.38、独立临时 user-data-dir、临时 Vite 同源中间件和独立 IndexedDB 数据库。测试结束关闭浏览器并删除临时配置；未加载现有业务页面、未使用用户浏览器 Profile、未调用真实 API。

| 真实浏览器场景 | 结果 |
|---|---|
| 建立 B04 数据库并由第二标签页打开 | PASS |
| 真实 Project + Canvas → Agent(Mock) → TaskRun → Asset 流程 | PASS |
| 生成 V1/V2，恢复 V1 追加 V3 | PASS；Version 链和 current 指针正确 |
| 双标签并发同一 Canvas 命令 | PASS；两边得到相同 ID，只提交一个文档 |
| Workflow 审核门状态同步 | PASS；节点等待审核时 TaskRun 为 `awaiting_approval` |
| Review 输出提交后刷新并恢复 Journal | PASS；1 个 Action、4 个 Version、审核素材仍可读、Journal completed、无 pending；受控 Runtime 完成剩余步骤后 TaskRun 为 `succeeded` |
| 中断真实 IndexedDB 事务 | PASS；回滚事务内 Canvas 行，没有部分写入 |
| 跨标签项目 Web Lock 竞争 | PASS；请求超时，写 callback 未进入 |

首次 Chrome 长流程曾挂起，定位为 Review 持有项目 Web Lock 后嵌套请求 Workflow Service 重新获取同锁。Service 现复用显式锁上下文并在当前上下文读取 Workflow Repository；最终以上场景通过。这属于已修复的真实浏览器缺陷，不把此前挂起算作通过。

本轮真实浏览器不覆盖 Firefox/Safari、实际磁盘耗尽、浏览器存储逐出、设备间同步或用户数据迁移；不得据此声称跨浏览器兼容或数据永久保留。

# 测试与真实浏览器证据

日期：2026-11-08；测试使用独立临时 Chrome 配置、空白同源测试页、独立测试数据库，结束后删除配置，不触及用户浏览器数据或真实 API。

| 项目 | 实际结果 |
|---|---|
| `npm test` | 69 通过、0 失败、0 跳过；其中 B02 14 项采用 fake-indexeddb，其余为现有回归 |
| `npm run typecheck` / `npm run lint` / `npm run build` | 通过；主 JS 467.28 kB |
| `node scripts/infrastructure-b02-browser.mjs` | 通过，下列为真实 Chrome / 原生 IndexedDB 和 Web Locks |

真实浏览器断言：两标签并发同 key ID 分配得到同一 ID、不同 key 得到不同 ID；同一素材同时保存得到相同引用；刷新后 ID、Blob、Metadata 可读取；保存结果摘要与独立 `shasum -a 256` 一致，同长度字节篡改触发 CORRUPT_DATA；Pin 状态和收据跨标签可见（journal 验证器是模拟）；写命令收据时模拟 QuotaExceededError，真实 IDB 事务回滚 ID、Blob、Metadata、Receipt；另一个真实事务显式抛出模拟配额异常并验证回滚；锁被另一标签 steal 后写入拒绝；真实升级阻塞报错且后续不偷偷升级；测试数据库被删除后普通 open 拒绝静默重建。

配额不足是**在真实浏览器中注入 QuotaExceededError**，没有填满真实磁盘，也不能证明所有浏览器逐出策略。临时清理的引用检查和 pin 的 journalCheck 是模拟；v1→v2 成功升级、存储 API 不支持/拒绝、同事务中途 Guard 失效和自动提交后的恢复错误由 fake-indexeddb / 模拟测试覆盖。其他浏览器和真实用户数据未测试。

首轮浏览器脚本中手写的 SHA-256 预期值错误，随后通过系统 `shasum -a 256` 独立计算并更正；最终比较、篡改检查均通过。没有降低断言。

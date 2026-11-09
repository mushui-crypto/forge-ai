# B03 浏览器测试结果

日期：2026-11-08。真实浏览器脚本 `npm run test:browser:p045-b03` 使用临时独立 Chrome 用户目录，真实 IndexedDB 与 Web Locks；结果与 fake-indexeddb 自动化测试分开记录。

| 真实 Chrome 场景 | 结果 |
|---|---|
| v2 → v3 升级并保留旧 Blob 和 metadata | PASS |
| 双标签同一项目提交同一 Canvas 命令，写入串行且重放一条记录 | PASS |
| 刷新页面后从 Repository 读取 Canvas 数据 | PASS |
| Journal-backed Material Pin、被引用素材 cleanup 保护 | PASS |
| Web Lock 被抢占/失效后拒绝后续 Repository 写入 | PASS |
| 升级被旧连接阻塞时保留原 v2 schema，不晚到完成 | PASS |

该脚本真实覆盖浏览器数据库升级、标签间锁和刷新。素材内容摘要与版本不可变等其余细节由自动化测试覆盖；本次浏览器场景没有模拟物理磁盘耗尽，也没有验证跨设备同步或存储逐出后的字节恢复。B02 已分别记录素材持久化和浏览器能力限制，本阶段不作永不丢失承诺。

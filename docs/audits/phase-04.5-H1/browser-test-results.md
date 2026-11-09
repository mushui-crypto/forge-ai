# H1 最终真实 Chrome 验收

日期：2026-11-09。H1 独立临时 Chrome Profile，真实 IndexedDB / Web Locks。命令 npm run test:browser:h1；D1/E1/F1/G1 各自独立 Profile 回归。所有故障是明确 TEST_INJECTION，不是自然磁盘故障。

| 场景 | 结果 | 实际验证 |
|---|---|---|
| A 单资产 | PASS | Chrome 调用正式 Export Service 导出原文件，读取实际 Blob 字节 |
| B 多资产 | PASS | 三个正式资产导出，ZIP 解析及 manifest 三项映射 |
| C 指定版本 | PASS | 创建 V2 后指定 V1 导出，内容仍为 V1 |
| D 内容/MIME | PASS | text/plain、原文件名、实际字节；文件 SHA-256 校验；UI ZIP 实际下载 |
| E 素材完整性 | PASS | manifest 每条映射的字节大小和 SHA-256 均匹配 |
| F 项目隔离 | PASS | 跨项目读取/新建拒绝；UI 切换 Ashfall 无 SoulPact 导出 |
| G 文件名冲突 | PASS | 两种不同素材都叫 same.txt，稳定 Material ID 路径不覆盖 |
| H 重复幂等 | PASS | 来源乱序/重复去重复用原 ID，重复生成复用原文件；双标签创建同 ID |
| I 刷新恢复 | PASS | ready 刷新后显示；ExportRecord 跨刷新 Service 读取 |
| J 生成中断恢复 | PASS | 正式 Service 文件生成前测试注入，failed/root 持久化；刷新 Export UI 自动恢复 ready |
| K 下载失败 | PASS | 测试注入 anchor.click 抛错，页面显示下载未能触发；不改变 ready 状态 |
| L 历史来源 | PASS | 永久删除已导出来源 Asset 后，原 Export 文件及来源快照仍可读 |
| M 共享素材 | PASS | 三资产共享两素材，ZIP 只有两份字节；删除共享 Asset 不删除另一 Asset 的素材 |
| N 旧 Mock Key | PASS | Export 页 Storage API 监控旧 execution/demo/agent Key 零读写 |
| O Review 共享模块回归 | PASS | npm run test:browser:g1，审核三种决定、历史追溯及旧 Key 监视通过 |
| P D1/E1/F1/G1 | PASS | 四个实际 Chrome 回归命令均通过；F1 首次时序失败已修复并重跑 |

## 额外异常与交互

素材损坏、缺失、QuotaExceededError、Guard 丢失均在真实 Chrome 中测试注入，正式 Service 拒绝无效文件/写入，保留诊断或 Journal。Quota 恢复成功；Guard 丢失后文件未提交，重新取得有效锁后原根操作恢复。

两标签并发同 revision 的生成命令仅一个提交，另一个 REVISION_CONFLICT；另一标签持真实项目 Web Lock 时，带 30ms 超时的正式 LockManager 返回 LOCK_TIMEOUT，callback 不执行。

390px 无横向溢出，真实 Tab 焦点可见。现有 Industrial Creative 视觉保留，使用既有 Button/Panel 并补齐明确按钮边界。

## 文件证据

Chrome 允许下载到隔离 Profile 目录，实际读取 ZIP 文件并校验签名。独立 Python zipfile 自动化另验 CRC、manifest 和原字节。浏览器 UI 的文案只表示下载已触发，不承诺用户落盘成功。

截图：h1-export-ready.png、h1-schema-upgrade.png、h1-recovered-after-interruption.png、h1-corruption-diagnostic.png、h1-download-failure.png、h1-export-narrow.png。机器可读结果：chrome-matrix-evidence.json。

A–H、L–M 的深层数据断言通过 Chrome 页面中的正式 Service 执行，不是模拟 IndexedDB 单测；UI 另验选版本、创建、生成、下载、错误、刷新、隔离和窄屏。测试没有将两者混淆。

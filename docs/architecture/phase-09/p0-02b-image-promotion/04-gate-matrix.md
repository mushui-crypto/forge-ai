# P0-02B PR-A｜门禁矩阵

基线 W03 merge。状态按该行的范围判定。正式生产门禁维持 **Blocked**，PR-A **In Progress**。

| 门禁 | 代码现状 | 已有历史证据 | 本轮实际验证 | 状态 |
| --- | --- | --- | --- | --- |
| PNG/JPEG 来源、完整性和权限 | 已实现来源、对象校验与最终授权 | L1 / C02-04B 通过 | PG/RustFS 回归通过，跨项目、角色撤权、对象篡改均拒绝 | Passed |
| 独立进程及叶组真实 OOM | 正式 systemd unit 和 cgroup v2；测试进程另用同限额叶组 | 资格入口真实 OOM，隔离 Partial | 五个真实内核 OOM，API sibling 组、叶组退出与销毁 | Passed（隔离试验） |
| OOM-01 解码前 | 测试注入在 decoder 输入处理前 | 正式路径未验证 | 503、OOM 计数、退出及快照一致 | Passed（隔离试验） |
| OOM-02 解码中 | 测试注入在 raw 首个 chunk 到达、verifier 返回前 | 正式路径未验证 | 503、OOM 计数、退出及快照一致；native 像素计算期间的注入未验证 | Partial |
| OOM-03 连续 OOM | 请求派发有界、unit 无重启 | P0-02A 协议故障回归 | 三个不同 Output 单次派发，API 持续有响应，叶组释放；长期资源曲线未测 | Passed（隔离短负载） |
| OOM-04 之后新 JPEG | API 可提交新 Output | L1 协议故障后的人工恢复 | 真实 decoder 恢复 201，原键重放无重复；正式 broker latch 恢复未测 | Passed（隔离试验） |
| API/只读业务/固定版本/PG | 探针与 Worker 逻辑独立 | 正式 Crash 通过，历史 OOM 无窗口样本 | 603 样本成功，API PID 不变；内核 OOM 至清理须独立定时取样 | Partial |
| 事务、引用、幂等及原任务状态 | 锁、收据、事务写入；复用原对象 | L1、C02-04A/B 通过 | 五轮 503 前后 11 张表及全桶一致，恢复恰好一份版本与收据 | Passed（隔离试验） |
| 普通 Crash、timeout、OOM 分类 | timeout/quarantine 独立，OOM 和普通崩溃可同为 unavailable | L1 四类协议故障 | OOM 由内核计数确认；正式 ingress API 到 unit/内核的分类及关联未验 | Partial |
| 正式 ingress、broker、unit 和 latch 端到端 | 现有正式单元；当前缺关联及安全注入接缝 | 正式 Crash 通过，历史 OOM Partial | 未在本轮正式服务装配中注入 | Not Tested |
| 正式 OOM 后使用原命令人工恢复 | 原命令与直接 Image 收据键可重放 | L1 协议故障手动重试和重启回读 | 隔离专项验证新请求及其重放；真 OOM 后正式原命令未验证 | Not Tested |
| 付费账单核对 | 本轮零模型调用 | P0-02A 供应商账单未核对 | 测试项目零模型 Invocation | Not Applicable |
| 生产 Image Promotion | 开发关闭，独立生产准入必需 | P0-02A Passed，P0-02B Deferred | 当前只有隔离故障证据，正式链路与窗口缺口见 PR-B | Blocked |

证据见 [实际结果](03-oom-evidence.md)。修复项及复验见 [PR-B 待办](05-pr-b-task-list.md)。

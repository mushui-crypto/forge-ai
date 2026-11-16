# PR-B1｜验收矩阵

| 条目 | 状态 | 证据范围 |
| --- | --- | --- |
| B01-01 正式链路审计 | Passed | HTTP 至 broker、unit、Sharp、清理和 latch，代码与实测对应。 |
| B01-02 Request / Task / Invocation / PID 关联 | Passed | API 的 requestId+taskId，ingress、broker、systemd 日志及真实测试结果。正常 unit 被回收后，出口时刻可能不可取。 |
| B01-03 正常、OOM、普通 SIGKILL、Timeout | Passed | 正式实测与分类专项。SIGKILL 无 OOM 证据保留 ProcessCrash，明确叶组增量优先于笼统 signal。 |
| B01-04 无法确认、CleanupFailed | Passed | 正式 monitor 注入后物理清理确认但 latch 保留，分类 Unknown。一次快速调试触发 systemd 启动限额，真实记录 CleanupFailed；逻辑专项另覆盖清理失败。 |
| B01-04 Cancelled / WorkerUnavailable | Partial | 分类专项覆盖取消与不可用，未执行正式 HTTP 取消和 broker 断连注入。 |
| B02-01/03 正式隔离装配与预检 | Passed | 独立 Docker Linux/systemd、真实 API、PG、RustFS，冻结 cgroup 限制、UID、socket 与沙箱。 |
| B02-02 解码前、连续 OOM | Passed | 正式 unit 中真实内核 OOM，实际退出、叶组清理、一次派发，无新收据或版本。 |
| B02-02 raw 输出阶段 OOM | Passed | 首个 raw chunk 已交付，verifier 尚未结束时触发真实 OOM。 |
| B02-02 原生像素计算期间 OOM | Not Tested | 本轮接缝发生在 raw 输出阶段。 |
| B02-04 结构化证据 | Passed | HTTP 与 broker 原始记录、systemd journal、cgroup 前后、latch 和调试停止案例。 |
| B03 真实故障短窗口及完整恢复 | Not Tested | 本轮健康探针仅用于预检及场景收尾。 |
| B04 生产 Image Promotion | Blocked | 仍需独立验收与生产准入裁决。 |

见[证据与执行结果](04-test-evidence.md)及[下一阶段交接](06-pr-b2-handoff.md)。

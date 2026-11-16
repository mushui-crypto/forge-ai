# PR-B2｜正式故障矩阵

状态针对本轮正式隔离装配中的实测范围。原始事件包含 HTTP requestId、taskId、Invocation ID、PID、资源计数、退出值、探针、清理及 latch。合成对象和 DB 指纹按各次隔离试验单独记录。

| 场景 | 状态 | 结果 |
| --- | --- | --- |
| OOM-01 | Passed | 正式 decoder 输入前真实内核 OOM，503；无部分提交，叶组和相关 PID 清理。 |
| OOM-02 | Partial | 首个 raw 像素块到达后真实内核 OOM，503。原生像素计算期间为 Not Tested。 |
| OOM-03 | Passed | 连续三次实际 OOM、三个请求各一次派发，无新增版本或 Receipt。各窗口可用性见 [探针](02-failure-window-probe.md)。 |
| OOM-04 | Passed | 普通故障清理后，同一 API 上原键重提以及新合法 Output 各返回 201、提交一次。 |
| CRASH-01 | Passed | 普通 SIGKILL 对照 503，分类 ProcessCrash，内核计数无增量，latch 释放。 |
| TIMEOUT-01 | Passed（B2 主矩阵） | 原 broker 截止时间，503 MEDIA_WORKER_TIMEOUT，清理确认。独立 B1 回归的截止边界异常另见下方。 |
| CANCEL-01 | Partial | 客户端实际 AbortError，无 HTTP 回复。Worker 在 broker 原截止时间结束并确认清理。当前 HTTP 断开未传播成 Worker Cancelled。 |
| DISCONNECT-01 | Passed（安全隔离） | 活动 decoder 期间 broker 被中断，HTTP 503 MEDIA_WORKER_UNAVAILABLE。systemd 自身期限终止 decoder、相关 PID 消失，latch 保留，无业务写入。broker 已退出，本次无其终态分类，记录为空。 |
| LIMIT-01 | Passed | 连续五次普通故障后第六次启动受原限频拒绝，503 MEDIA_WORKER_QUARANTINED。未触发自动重试；等待 10.5 秒后 latch 仍拒绝后续 invocation。成功退出的 inactive 单元会回收并重置计数。 |
| MONITOR-01 | Passed | 现有监控故障标记被活动 broker 观测，结果 Unknown，叶组物理清理完成、latch 保留，后续请求无新 invocation。 |
| CLEANUP-01 | Passed（启动结果不确定） | 限频导致 broker 无法确认启动与清理，记录 CleanupFailed、cleanup unconfirmed、无新 invocation、latch 保留。活动 decoder 有意保留 PID 的场景为 Not Tested。 |

超时有独立反例。一轮 PR-B1 回归在约 30 秒内从监控读走到 `monitor_unavailable`，实际返回 503 MEDIA_WORKER_UNAVAILABLE；叶组已清理，latch 保留。具体 `systemctl show` 观察晚于剩余期限，故障被按现有不确定路径隔离。本轮保留证据和现有策略，纳入生产门禁审查。另一轮宿主机压力保护在执行期限前终止请求，未按 Timeout 或 OOM 计入通过。

[原始试验与回归索引](evidence/README.md)

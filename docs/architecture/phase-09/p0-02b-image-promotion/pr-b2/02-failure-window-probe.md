# PR-B2｜独立故障窗口探针

探针进程在 API 同级的 supervisor cgroup，独立于 broker 和 decoder。在 HTTP 授权业务读和独立 PG 连接中检查 health、Output、固定 AssetVersion、`SELECT 1` 和 API PID 状态。每条通道仅一个请求在途，500 ms 固定超时。默认 50 ms，可配置 5–250 ms，调度使用绝对 tick；记录 start/end、耗时、调度延迟、超时和漏采。Cookie 与测试连接地址只通过本地 IPC，证据不含凭据。

同一 Linux boot ID 下，Node `process.hrtime` 与 Python `time.monotonic_ns` 均以 CLOCK_MONOTONIC 取时，systemd 提供单调微秒，内核日志提供 printk 微秒。内核事件要求属于当前一次性容器的 decoder 叶组，且在本次 unit 启动至退出之间只有一个匹配。T0 是 API 进入 Promotion 处理，T1 是 unit 主进程启动，T2 是内核 memcg OOM 记录，T3 是 unit 主进程退出，T4 是 broker 开始清理，T5 是清理确认，T6 是 latch 与终态记录，T7 是客户端收完 HTTP 响应的上界。T7 不作为 T2 的替代值。T3 对应 wrapper 主进程，内核 host PID 与容器内 PID 空间不同。

每条通道要求 T2–T5 之间至少一个完整成功样本，有邻近前后成功样本，且与窗口重叠的采样没有漏采或失败。窗口和失败原因逐次记录。达到一次真实窗口校准后才进入矩阵。较短的后续窗口逐一评定。

| 场景 | T2→T5（ms） | 窗口内 health / Output / Version / PG / PID | 结论 |
| --- | ---: | --- | --- |
| 预检 50 ms | 30.446 | 0 / 1 / 1 / 1 / 1 | Not Verified |
| 预检 10 ms | 38.017 | 4 / 2 / 2 / 4 / 4 | Not Verified |
| 预检 20 ms | 44.949 | 3 / 2 / 1 / 3 / 2 | Passed |
| oom-before | 30.529 | 2 / 0 / 1 / 1 / 2 | Not Verified |
| oom-during | 17.515 | 1 / 1 / 1 / 1 / 1 | Passed |
| oom-repeat-1 | 22.593 | 1 / 1 / 1 / 1 / 1 | Passed |
| oom-repeat-2 | 11.665 | 0 / 0 / 0 / 0 / 0 | Not Verified |
| oom-repeat-3 | 22.321 | 1 / 1 / 1 / 1 / 1 | Passed |

20 ms 校准相对 T2 的实际时间线（ms）：

| T0 | T1 | T2 | T3 | T4 | T5 | T6 | T7 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| -425.513 | -385.991 | 0.000 | 20.214 | 44.719 | 44.949 | 45.267 | 50.784 |

50 ms 未取得窗口内 health 请求，10 ms 窗口内 Output 与 Version 分别漏采一次。20 ms 校准五条通道均完整，本轮较短窗口仍出现漏采。没有把调度缺口解释为 API 失败。原始样本、窗口时序、systemd journal 与重放日志见 [证据索引](evidence/README.md)。

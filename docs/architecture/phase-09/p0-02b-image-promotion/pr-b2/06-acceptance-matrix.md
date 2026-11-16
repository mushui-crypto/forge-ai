# PR-B2｜门禁矩阵

| 门禁 | 状态 | 证据 |
| --- | --- | --- |
| 独立探针可跨越真实故障 | Passed | 20 ms 校准五通道在 44.949 ms 真实窗口内完成请求。 |
| 每次 OOM 的短窗口持续可用性 | Partial | 逐次判断，存在样本缺口。[窗口](02-failure-window-probe.md) |
| 正式故障、分类及安全停止 | Partial | 已执行矩阵；原生解码阶段与取消传播仍有缺口。[矩阵](03-formal-failure-matrix.md) |
| 普通清理与同一 API 恢复 | Passed | 叶组和 PID 消失，latch 自然释放；原命令和新命令回复 201。 |
| 不确定故障的 latch 保留与拒绝 | Passed | 监控故障保留 latch，拒绝后续 decoder invocation。 |
| 不确定故障授权释放 | Not Tested | 缺少具授权和审计的正式流程。[恢复](04-recovery-and-idempotency.md) |
| PG/RustFS/版本与 Receipt | Passed | 13 张表、对象键/长度/SHA、固定版本、重启后重放及跨项目拒绝。[数据](05-data-integrity.md) |
| 费用安全 | Passed | 真实付费调用为 0。 |
| 生产准入 | Blocked | 独立审查和剩余证据待补。[预评审](07-production-gate-review.md) |

## 运行命令与结果

隔离测试使用锁文件匹配的 `FORGE_OOM_TEST_IMAGE=forge-output-worker-systemd`、LinuxKit arm64、Node 22.23.5、systemd 252、PG 17 和独立 RustFS。静态检查使用本机 Node 24。测试计数含 Node 父测试，历史证据未计入。

| 实际命令 | Passed | Failed | Skipped | 说明 |
| --- | ---: | ---: | ---: | --- |
| `scripts/p09-oom-acceptance/run-isolated.sh window`（默认 50 ms） | 0 | 2 | 0 | 窗口缺 health，Not Verified。 |
| `FORGE_PROBE_INTERVAL_MS=10 scripts/p09-oom-acceptance/run-isolated.sh window` | 0 | 2 | 0 | 重叠窗口有漏采，Not Verified。 |
| `FORGE_PROBE_INTERVAL_MS=20 scripts/p09-oom-acceptance/run-isolated.sh window` | 2 | 0 | 0 | 五条通道通过校准。 |
| `FORGE_PROBE_INTERVAL_MS=20 scripts/p09-oom-acceptance/run-isolated.sh recovery` | 11 | 0 | 0 | 最终串行；首轮 6 通过、2 失败，内存压力保护停止。 |
| `scripts/p09-oom-acceptance/run-isolated.sh recovery-limit` | 2 | 0 | 0 | 沿用原启动限额；快速成功用例曾未触发限制。 |
| `scripts/p09-oom-acceptance/run-isolated.sh recovery-disconnect` | 2 | 0 | 0 | 真实 broker 中断。 |
| `python3 -B scripts/p09-media-worker/failure-classification-test.py` | 8 | 0 | 0 | 分类逻辑覆盖。 |
| `scripts/p09-oom-acceptance/run-isolated.sh formal` | 11 | 0 | 0 | B1 最终复跑通过；首次 7 通过、2 失败，30 秒边界读取不确定保留 latch。 |
| `scripts/p09-oom-acceptance/run-isolated.sh oom` | 5 | 0 | 0 | PR-A 原装配回归。 |
| `scripts/p09-oom-acceptance/run-isolated.sh regression` | 34 | 0 | 0 | Promotion 权限、幂等、固定版本不可变性、D1 Output 读写；嵌套 B04 另 49 通过。 |
| `npm run typecheck`、`npm run lint`、`npm run build` | 3 | 0 | 0 | 均退出 0。 |

Not Tested 为原生像素计算期间 OOM、活动 decoder 有意残留、具授权和审计的 latch 释放及其后恢复。取消传播和全矩阵连续可用性保留 Partial。最终运行结果及早期失败见[原始证据](evidence/README.md)。

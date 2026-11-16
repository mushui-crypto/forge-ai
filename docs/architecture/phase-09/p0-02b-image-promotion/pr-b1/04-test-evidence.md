# PR-B1｜测试证据

2026-11-16。Docker LinuxKit 6.12.76 arm64、systemd 252、Node 22.23.5。使用锁文件一致的缓存镜像 `forge-output-worker-systemd`，SHA-256 `9b322eacbd782cab28279f987ace513603b0d3efa6d94f8fefb27b1590e10335`。PG 17 与 RustFS 使用独立网络和一次性存储，公共端口和付费 Provider 调用均为 0。API 以专用非 root UID 运行。正式镜像与测试注入的文件 SHA 见 preflight 记录。

## 正式验收装配实测

| 场景 | HTTP | Worker 分类 | systemd Result | slice oom_kill 增量 | 清理 / latch |
| --- | ---: | --- | --- | ---: | --- |
| normal | 201 | Succeeded | success | +0 | confirmed / 释放 |
| oom-before | 503 | OOMKilled | oom-kill | +3 | confirmed / 释放 |
| oom-during | 503 | OOMKilled | oom-kill | +4 | confirmed / 释放 |
| oom-repeat-1 | 503 | OOMKilled | oom-kill | +3 | confirmed / 释放 |
| oom-repeat-2 | 503 | OOMKilled | oom-kill | +3 | confirmed / 释放 |
| oom-repeat-3 | 503 | OOMKilled | oom-kill | +3 | confirmed / 释放 |
| crash | 503 | ProcessCrash | signal | +0 | confirmed / 释放 |
| timeout | 503 | Timeout | signal | +0 | confirmed / 释放 |
| monitor-uncertain | 503 | Unknown | signal | +0 | confirmed / 保留 |

五次 OOM 逐条关联同一 HTTP 请求与实际脚本、unit Invocation ID 及进程。叶组计数或已关联 systemd oom-kill 支持分类，并同时观测到父组累计增量。父组自身及容器根的本地 oom_kill 未增长。Crash 的 SIGKILL 与 Timeout 无 OOM 增量。每个串行场景仅派发一次；失败 HTTP 的固定版本和业务收据计数保持。两个并发 HTTP POST 均返回 201，各有独立 requestId、taskId、Invocation ID 及提交。原 API 进程完成每轮健康检查。该检查覆盖预检和场景收尾。

清理不确定用例由既有 monitor marker 触发。broker 杀掉叶组，物理退出与删除已确认，故障证据分类 Unknown 且 latch 持久保留。一次早期快速调试触发 systemd 默认启动限额，后续启动不确定进入 CleanupFailed 并留 latch。在最终验收矩阵中按原限额间隔运行，无需修改 unit 限制。另一次受保护运行在 VM 内存压力保护触发时安全终止，未记录为 OOM。两种停止的原始记录均保留。

## 测试结果

| 命令或范围 | Passed | Failed | Skipped | Not Tested |
| --- | ---: | ---: | ---: | --- |
| `python3 -B scripts/p09-media-worker/failure-classification-test.py` | 8 | 0 | 0 | — |
| `python3 -B scripts/p09-media-worker/cleanup-regression.py` | 1 | 0 | 0 | 逻辑测试使用临时假 cgroup |
| `FORGE_OOM_TEST_IMAGE=forge-output-worker-systemd scripts/p09-oom-acceptance/run-isolated.sh formal` | 11 | 0 | 0 | 原生像素计算期间 OOM、正式取消/断连、B03 |
| 同一 runner 的 `oom`（PR-A 测试 peer 回归） | 5 | 0 | 0 | 正式链路由上一行单独验证 |
| 同一 runner 的 `regression`（Promotion、权限与幂等） | 34 | 0 | 0 | Chrome |
| D1 启动的 B04 嵌套测试 | 49 | 0 | 0 | — |
| `npm run typecheck`、`npm run lint`、`npm run build` | 3 | 0 | 0 | — |

上表 Node 计数包含父测试。前期预检曾因 Docker exec 位于 cgroup 根或 socket 尚未绑定而停止，bootstrap 迁到独立组并等待 socket 后通过。此前遇到 systemd 回收空闲 unit 后清除状态、SIGKILL 与 OOM 通知竞争，用真实终态和叶组计数复核并完善分类。以上调试轮次不计入通过数。

## 原始记录

- [HTTP、关联、预检和 cgroup 记录](evidence/formal-cases.jsonl)
- [systemd journal JSONL](evidence/formal-journal.jsonl)
- [启动限频与内存压力保护停止](evidence/guard-stop-journal.jsonl)

使用 journal 的 `_BOOT_ID` 与 `__MONOTONIC_TIMESTAMP`、broker 的 Invocation ID 和单调时钟核对。同一请求的 HTTP 时间用于辅助关联。计数快照证明内核事件已发生；场景未量化从内核事件至清理的持续业务可用性，也未执行完整恢复验收。

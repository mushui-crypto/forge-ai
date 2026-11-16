# PR-B1｜正式 Worker 调用链

基线 `670a87639ae6e2b67e7acf57f3dc5c9f824e3cb9`。[PR #27](https://github.com/mushui-crypto/forge-ai/pull/27) 已合并且 [main CI](https://github.com/mushui-crypto/forge-ai/actions/runs/43883507035) 通过。采用独立 worktree。历史证据及范围见 [PR-A](../01-current-state-audit.md)、[生产验收计划](../../p0-02-decoder-oom-acceptance-plan.md)及[Phase 09 矩阵](../../acceptance-matrix.md)。

| 层 | 输入、输出与身份 | 超时、检测及清理 |
| --- | --- | --- |
| HTTP/API | `POST /api/v1/projects/:projectId/workflows/executions/:executionId/outputs/:outputId/promote`，会话、CSRF、权限、来源、Material SHA 和业务 Receipt 前置。API 创建 `taskId`，日志与 HTTP `requestId` 关联。 | API adapter 32 秒 deadline，并销毁本地 socket。API 在解码外等待，正式写事务重新授权并核验一致性。 |
| Unix socket / ingress | API 非 root 专用 UID，必须同时通过 socket 权限和 ingress 的 SO_PEERCRED。输入是有界 JSON 身份头和匹配长度图片字节，输出是同一协议身份及状态。ingress 作为 forge-media-worker 用户、forge-media-promotion 主组运行。 | 30 秒传输预算，终态至多 32 秒。断连、无法访问 broker 或非匹配回执维持既有 API 错误。 |
| Broker | root、forge-media-worker 组、仅 CAP_CHOWN，验证入口 UID、显式 Promotion 开关、协议、SHA、长度与 cgroup。串行单任务启动固定 unit。 | 30 秒单调 deadline，≤2 秒清理，轮询 cgroup、系统压力与对端 EOF。异常仅杀专用 decoder cgroup。 |
| Decoder unit | `forgemedia.slice/forge-media-decoder.service`，用户 forge-media-decoder。systemd 创建 invocation，wrapper 等待 go 文件；broker 验证 PID、专用 cgroup 及边界后放行。wrapper 运行仓库 Sharp 子进程。 | `OOMPolicy=kill`、`Restart=no`、`KillMode=control-group`、`RuntimeMaxSec=30s`。沙箱阻止访问其他任务、私有 socket、Docker socket 和配置。 |
| Result、Cleanup | wrapper result 通过专用文件进 broker；broker 状态与应用层回执分开记录。成功回执触发 API 事务；失败沿用原状态映射。 | broker 启动前设置 latch。只有叶组消失、观察到的 PID 全部退出且监控可信时释放。monitor 不可用时即使物理清理确认也保留 latch。 |

叶组 256 MiB / 32 PID / 零 swap / group OOM，媒体父组 512 MiB / 96 PID / 零 swap。Broker 保留宿主内存 MemAvailable 与 PSI 保护。正式协议与 API 错误码保持兼容。

代码入口见 [API](../../../../../server/src/api/business-router.ts)、[Promotion](../../../../../server/src/modules/workflow-runtime/promotion.ts)、[API adapter](../../../../../server/src/modules/workflow-runtime/promotion-worker.ts)、[broker](../../../../../scripts/p09-media-worker/runtime.py)、[units](../../../../../scripts/p09-media-worker/units)及[decoder](../../../../../scripts/p09-media-worker/decoder.mjs)。

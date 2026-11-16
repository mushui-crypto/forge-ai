# PR-B1｜关联与分类

API 已用 `requestId` 和 `taskId` 关联派发及失败。broker 和 ingress 仅记录验证过的 `taskId`，不把 HTTP 信息、字节、Cookie 或凭据放入服务日志。Broker 放行前记录该任务固定 unit 的 Invocation ID、主 PID 和叶组。终态记录实际子进程 PID（可见时）、systemd 退出类型和值、开始与退出时钟、前后内核计数、broker 截止时间动作、清理与 latch。缺失字段使用 null 或未观察状态。每个请求写有限条结构化事件，无图片或原始命令输出，证据采样字段来自固定清单。

`promotion_result` 在同一 broker 请求路径生成。终态和启动引用通过 Invocation ID 精确对应；若 systemd 清空 ID，要求 PID 与启动时间双匹配。正常退出后 systemd 可卸载 unit 并清空所有终态标识，此时成功还要求 broker 本次截空的私有报告中 wrapper 的启动 PID 与启动观测一致，以及正式成功与清理。没有对应的实际退出时钟则保留零值。journal 的 `_BOOT_ID` 和单调时间与同一内核启动的 systemd 时钟比较，HTTP UTC 时间仅用于辅助。同个 invocation 内可追踪进程退出和 broker 观测；内核实际故障时刻与退出时刻各自使用其来源。

| 分类 | 依赖证据 |
| --- | --- |
| OOMKilled | 已关联 unit 的 `Result=oom-kill`，或已关联的 SIGKILL 加本次专用叶组 `oom_kill` 增量。systemd 可能先观测 SIGKILL，叶组内核计数更具体。 |
| ProcessCrash | 已关联的 systemd signal/core-dump。普通 SIGKILL 仅在没有可疑 OOM 佐证时归在这里。 |
| Timeout | systemd 真实 deadline，或 broker 真实截止与相应终止动作。 |
| Cancelled | broker 已观察到明确的取消或 socket EOF，且无冲突终态。取消指 broker 对端，HTTP 客户端取消传播范围沿用现状。 |
| WorkerUnavailable | 上游 socket 连接失败、隔离 latch 拒绝或没有已启动 invocation 的明确执行不可用。 |
| CleanupFailed | broker 未能确认本次清理或启动状态不确定，保持隔离。 |
| Unknown | 无法绑定 unit、监控数据缺失、非归因父组计数、有冲突的终态或无法可靠解释的退出。 |
| Succeeded | 已确认的解码成功和本次 unit 关联。 |

分类只进入现有结构化日志。Unix socket 响应、HTTP 错误码、冻结业务契约、授权与事务流程均沿用原映射。

# PR-B1｜正式隔离装配

在独立 worktree 根运行。需要可信 Docker、容器内可写的私有 cgroup v2、systemd 252+ 和匹配 checkout 锁文件的 Linux Node 依赖。可从仓库 [Dockerfile](../../../../../scripts/p09-oom-acceptance/formal/Dockerfile) 构建，或用 `FORGE_OOM_TEST_IMAGE` 复用匹配镜像。

```sh
scripts/p09-oom-acceptance/run-isolated.sh formal > formal-run.log 2>&1
```

运行器为测试创建无对外端口的内部 Docker 网络和一次性 PG、RustFS、systemd 容器。容器 root 的限制为 1536 MiB、零 swap、256 PID。systemd 仅作私有容器的 PID 1。setup 要求 runner 的 tmpfs 标记、容器身份、边界值和未占用目标路径，源码只读挂载，无宿主 Docker socket 或系统服务路径。容器的 privileged 用于私有 cgroup 管理和 systemd 沙箱能力；正式单元文件按原样安装，原资源限制、沙箱、UID 校验以及 broker 流程生效。测试故障通过仅在隔离容器中写入的 root 控制模式文件与 decoder unit drop-in 注入。

预检验证控制器、unit 资源、实际父组限制、OOMPolicy、两层 socket owner/mode、UID、API 非媒体组、清理接口存在与健康端点可达。broker 每次检查叶组实际值、可清理性、unit 启动身份及上下文后才放行。任何预检或测试断言失败即停止当前轮。受控用例之间间隔 2.5 秒，以适应现有 systemd 5 次/10 秒启动限额。

| 故障 | 隔离接缝 |
| --- | --- |
| 解码前 OOM | 子进程加载解码模块前，固定 touch 280 MiB Buffer。 |
| 解码过程阶段 | 仅测试进程的模块 hook 在 Sharp 首个 raw chunk 到达后、像素预算检查前触发同一负载。原生像素计算期间的 OOM 仍为 Not Tested。 |
| 连续 OOM | 三个不同合成 Output，顺序提交。 |
| 普通 Crash | 控制端核验活动叶组与子进程后，对现有 decoder unit 的主 PID 发 SIGKILL。 |
| Timeout | 子进程在开始处理输入前等待，触发原 broker 或 systemd 期限。 |
| 清理不确定 | 活动 decoder 中启用既有 monitor 故障标记，验证物理退出后 latch 仍保留。 |

所有输入均由本地生成的 PNG 提供。API 走既有 HTTP + 真 PG/RustFS，使用隔离 socket 和生产同形的三个 unit。用户请求无选择故障的参数。停止后删除自己的容器、匿名卷及网络，保留外部重定向日志。旧 PR-A `oom` 和 `regression` 模式仍可独立运行。

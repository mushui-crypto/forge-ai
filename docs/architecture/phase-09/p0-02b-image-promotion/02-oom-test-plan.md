# P0-02B PR-A｜隔离 OOM 方案

在项目 worktree 根目录执行。预备 Docker Linux cgroup v2，支持 private cgroup namespace 和容器内资源控制器委派。运行器新建内部 Docker 网络、PostgreSQL 17、RustFS 和有硬上限的测试容器，使用匿名卷与只读源码挂载，对外无监听端口。PG 信任认证仅用于本轮新建的内部网络，无共享或生产数据库。容器退出清理自己的服务、网络、匿名卷。只在受信任的本机 Docker 上运行带 privileged 的测试容器，沙箱需要它为自身私有 cgroup 树开启控制器。

```sh
scripts/p09-oom-acceptance/run-isolated.sh oom
scripts/p09-oom-acceptance/run-isolated.sh regression
```

可设置 `FORGE_OOM_TEST_IMAGE` 复用可信本地依赖镜像。镜像需要 Node 22.23+ 或 24、procps、socat，并在 `/workspace` 含与 checkout 一致的锁文件和对应 Linux 依赖。默认复用仓库 D1 Linux Dockerfile 构建。

测试组装复用 C02-04B 的真实 HTTP、PG 和 RustFS。真实 API 走原 Unix 协议适配器；本地测试 peer 对请求的字节、SHA 和任务 ID 做校验，启动仓库 Sharp decoder 并在放行前核验其 PID 已进入专用叶组。API 和探针在 supervisor sibling。父组 512 MiB / 96 PID，叶组 256 MiB / 32 PID，零 swap，group OOM。唯一的故障操作是向 decoder 注入 280 MiB 固定填充；OOM 证据要求退出为 SIGKILL，叶组 oom、oom_kill、oom_group_kill 增长且 watchdog 未触发，父组与容器根本地 OOM 计数保持零。

| 场景 | 操作及判定 |
| --- | --- |
| OOM-01 | decoder 模块读取 stdin 前注入。期望 503、同任务内核 OOM、叶组移除且业务快照一致。 |
| OOM-02 | 读取第一个 Sharp raw pixel chunk 后、像素预算检查和 verifier 返回前注入。期望同样隔离与事务完整性。此接缝验证解码流水线的 raw 输出阶段。 |
| OOM-03 | 三个不同未资产化的合成 Output 连续注入。每次验证一次派发、关闭前后资源和状态、全桶对象清单和 SHA；全程探测 API。 |
| OOM-04 | 同一 API 上以新合法 JPEG Output 调用真实 decoder，预期 201、一个新固定版本和收据、原键重放无新增。 |

故障前先读已提交 Run / Output、Material、Asset 及固定版本和收据。请求前启动健康、授权 Output、授权固定版本和 PG `SELECT 1` 探针，各通道在完成后延时 30 ms 继续。记录请求单调钟、状态、延迟、API PID/cgroup/RSS、任务来源、叶组计数、退出及清理；故障后对比 11 张项目表及全桶对象的内容指纹、失败请求成功审计计数。先核验叶组清理，再提交恢复请求。实际可用性按采样覆盖报告。

能力预检失败、PID 未进入叶组、主 API/只读探针异常、上层出现本地 OOM、数据差异或内核证据不成立时终止专项。探针失败触发正在运行的测试 decoder 的取消，取消杀进程不会记作 OOM。观察结果不足以推进时保留输出。正式 systemd ingress、broker、服务调用身份、内核时间和清理窗口适用 [生产方案](../p0-02-decoder-oom-acceptance-plan.md)。

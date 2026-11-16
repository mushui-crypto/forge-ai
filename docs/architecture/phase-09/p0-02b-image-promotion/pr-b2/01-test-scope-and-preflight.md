# PR-B2｜范围与预检

基线为 `0c777a9b136f30c2e0b9da1f644d398ea30042de`。[PR-A #27](https://github.com/mushui-crypto/forge-ai/pull/27)、[PR-B1 #28](https://github.com/mushui-crypto/forge-ai/pull/28) 均已合并，[main CI](https://github.com/mushui-crypto/forge-ai/actions/runs/43887212221) 成功。独立分支 `phase09/p002b-pr-b2-recovery`，原混合工作区保留。

复用 [PR-A 隔离证据](../03-oom-evidence.md)、[PR-B1 正式装配](../pr-b1/03-isolation-test-setup.md)和[PR-B1 实测](../pr-b1/04-test-evidence.md)。主路径是 HTTP → API → Unix ingress → broker → systemd decoder unit → Sharp。测试装配启动 Docker LinuxKit arm64、systemd 252、Node 22.23.5、实际 PostgreSQL 17 与 RustFS，使用锁文件匹配的本地镜像 `forge-output-worker-systemd`。隔离网络无外部端口，PG 数据和桶均为一次性合成资源。

运行器预检私有 cgroup v2、父组 512 MiB／96 PID、decoder 256 MiB／32 PID、零 swap、group OOM、`OOMPolicy=kill`、socket 660 和服务 UID。API 为专用非 root UID；探针和 API 脱离媒体组。继承原 systemd 启动限频、30 秒执行期限、2 秒清理期限和压力保护。装配仅安装仓库正式 unit 及 PR-B1 既有的测试注入接缝。日志里的 kernel 路径关联仅适用于实测 Docker LinuxKit 命名布局。

首次矩阵过程触发内存压力保护，broker 隔离结束当前 decoder，测试退出并保留证据。共享虚拟机的其他运行状态可能影响 PSI。后续回合在压力回落、无其他本轮负载并行时串行启动。真实付费调用 0 次。

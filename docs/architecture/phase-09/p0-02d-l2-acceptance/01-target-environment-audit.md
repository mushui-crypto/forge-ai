# P0-02D｜目标环境审计

**Blocked — Target Environment Unavailable**。本轮未指定可访问的目标部署或获准演练的等效实例，未尝试登录历史主机。单台私有 Linux 是仓库里的部署建议，历史 Vultr Worker 记录不足以识别当前发布目标。 [部署选项](../d03-gate-01/deployment-options.md)

| 环境 | OS／架构与版本证据 | 配置指纹、权限和访问 |
| --- | --- | --- |
| 本地开发 | Darwin arm64；独立 checkout 基线 `a30a52fbcc4d335ae151588c63683a4a79107048` | 本地 Git／文件只读审计；`package-lock.json` SHA-256 `9560c64b58368bb0ca789e9ef8e1cbb227e81289e819b588b81e86025c3680c9`；未启动本轮业务服务 |
| 隔离验证 | 历史 LinuxKit arm64、systemd 252、PG 17 与 RustFS，P0-02C 经 [PR #30](https://github.com/mushui-crypto/forge-ai/pull/30) 合并；本机 Docker 可报告 Linux aarch64 / cgroup v2 | 历史专用非 root API UID、专用测试数据、容器内管理员记录；preflight 中保留运行材料哈希。 [隔离证据](../p0-02c-mvp-recovery/evidence/case-index.jsonl) |
| L2 目标 | 环境名、OS、架构、构建 SHA 和实际拓扑未知 | 未提供脱敏指纹、获准访问方式或演练权限；目标状态 Blocked |

已核对 PR #30 的 merge `ebda2bf03bb267a9a280105d77269e0b44bc3a71` 和 PR #31 的 merge `a30a52fbcc4d335ae151588c63683a4a79107048`。当前 main 的 CI 已完成成功。 [main CI](https://github.com/mushui-crypto/forge-ai/actions/runs/43899363116)

## 目标最少交接资料

1. 指定目标和用于演练的目标等效实例，提供获准的只读访问或由负责人导出的脱敏快照。附 OS／架构、构建 SHA、迁移序列／校验和与等效性差异。
2. 提供 API、副本到 ingress／broker／decoder 的服务名及启动方式，管理者和自动拉起策略，UID/GID、socket 权限、沙箱、实际 cgroup、swap、限频、监控及日志。附当前媒体开关、反代或网关暴露边界、认证与项目授权配置摘要。
3. 提供 PG 与 RustFS/S3 的部署边界、桶权限、版本／持久化、备份与保留策略、已验证的回退方式。提供合成测试项目和账号的获准操作范围、管理员演练权限、负责人和窗口。证据以别名、脱敏摘要及指纹记录，避免导出 Secret 或环境变量全集。

仓库可核对的参考是专用 UID 和 SO_PEERCRED、root 管理入口、512 MiB／96 PID 父组与 256 MiB／32 PID decoder、零 swap、systemd 启动限频。仓库中的测试 Compose 与 unit 为参考，实际有效配置须由目标实例证明。 [正式链路](../p0-02b-image-promotion/pr-b1/01-formal-worker-chain-audit.md)

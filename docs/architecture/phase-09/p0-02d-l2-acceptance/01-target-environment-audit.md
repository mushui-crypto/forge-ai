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

## 2026-11-17｜已获准的 Mac 目标等效夹具

Docker Desktop context `desktop-linux`，LinuxKit 6.12.76／aarch64／cgroup v2。已在用户批准范围内运行独立一次性夹具，使用验收 checkout `ddef7dfe3ba0e45c215d82fc5604e4e627a0fcaa` 的应用代码，另加本地测试入口。源码与锁文件只读挂载，锁文件与缓存镜像一致。容器 ID `652b60afa9d5e4976ffb5bcfc2e47e52f30cad69ae0a1b1f566186e3790accff`，独立内部网络 ID `6cab42bc53db224c0f28d627298e1d50f24e7fdeba52effca47dd276e9794233`。网络仅连通三个本次创建的容器，均无宿主端口绑定。PG 和 RustFS 无宿主目录绑定；测试仅接入对应内部服务。实体身份、镜像 digest 与配置指纹见 [结构化证据](evidence/mac-fixture.jsonl)。

应用容器通过 1536 MiB／256 PID／零 swap 的引导校验。媒体父组通过 512 MiB／96 PID／零 swap 的校验，decoder 使用正式 systemd unit（256 MiB／32 PID／零 swap），API 位于媒体组外，双 socket 权限与服务 UID 经过夹具校验。PG/RustFS 与应用共享同一 LinuxKit 虚拟机，数据库和存储容器未设置独立资源上限。API 为单实例测试子进程，正式媒体服务由 systemd 管理；该装配不能证明最终发布环境的外部 API 管理器、代理、部署拓扑和备份回退条件。

原 `forge-live-output-media` 继续运行，其挂载、PG 和 RustFS 均排除在操作范围外。一次性夹具及内部网络已回收。本次解除的是本机等效演练的访问阻断，最终发布部署的配置及等效性仍待核对。

## 2026-11-17｜收尾验证基线

PR #32 已合并至 `450ce554ec8c87cbe994ed7e9e88b99869b67bc6`，[该 SHA 的 CI](https://github.com/mushui-crypto/forge-ai/actions/runs/43901822040) 已成功。原未推送提交 `46ecc6f` 的变更应用到基于该 main 的独立 worktree。收尾运行源码 SHA 为 `79882f364849cb048916c79abc38e26beedb4adf`，后续文档提交只补证据。测试镜像、单独 PG/RustFS 容器、专用内部网络、配置哈希、UID、socket 模式和生效 unit 属性见[收尾证据](evidence/closeout-fixture.jsonl)的环境记录与 `preflight`。无主机端口发布，无 PG/RustFS 主机目录绑定。发布目标仍缺配置快照及负责人；交接范围见[正式部署清单](08-production-deployment-checklist.md)。

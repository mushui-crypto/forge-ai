# P0-02C｜本机管理员恢复

安装与 broker 同一版本的 `admin_recovery.py` 和 `runtime.py`。仓库的媒体打包脚本及隔离装配已包含两者。只在该 broker 所在的受信任 Linux 主机执行。

```sh
sudo /usr/bin/python3 /opt/forge-media-worker/qualification/admin_recovery.py inspect
sudo /usr/bin/python3 /opt/forge-media-worker/qualification/admin_recovery.py recover --confirm
```

`inspect` 只读。正常无 latch 时报告 Unsafe to Recover 和无事件，退出 0；Unsafe/Unable 需要处理时退出 1，参数或身份不合法退出 2。恢复只在返回 Recovered 后视为完成；若回复丢失，先检查归档和 journal。无事件时 recover 退出 1。

恢复前由管理员停止接收 Promotion HTTP 流量、停止使用专用 UID 的 API，并确认已有连接和事务退出。工具检查同一 boot、专用配置身份、broker PID、decoder unit 和待执行 job、叶组、已观察 PID、decoder UID 残留进程、监控能力和 systemd 启动限频时间。任何该 API UID 的进程仍在运行时拒绝恢复。需要等待原启动限额窗口自然经过。恢复后由管理员重新启动 API。工具不会启停服务、重置 systemd 限频或尝试重新提交业务请求。

Broker 在原串行 accept 路径中使用 Unix `SO_PEERCRED` 限制管理消息为本机 UID 0，确认命令还须显式确认并在请求有效期内。检查完成至归档之间没有该 broker 的 decoder 派发。进入恢复前不存在来自原故障 invocation 的可提交 worker 结果，已获验证结果的旧 API 请求则由专用 UID 的停止检查覆盖。由 root 直接启动 unit、调整身份文件和在恢复期间绕开应用入口均不属于这套运维流程。

启动 decoder 前保存 root-only 事件，记录故障 ID、taskId、boot、启动观测和可用的退出、PID 与计数摘要。恢复先 fsync 审计记录，再原子地把 latch 改名归档并核对内容。归档与配套审计记录一起构成持久恢复证据，已有故障 journal 保留。审计记录在 `/var/lib/forge-media-qualification/current/recovery-audit-<faultId>.json`，配套事件为 `recovered-<faultId>.json`。拒绝和终态进入结构化日志。归档不含图片、Cookie 或密钥。旧版空 latch、无法确认 boot/配置、异常监控能力或未知限频配置一律停止恢复。

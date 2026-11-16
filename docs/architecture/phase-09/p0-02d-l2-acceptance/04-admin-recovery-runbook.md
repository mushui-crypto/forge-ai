# P0-02D｜管理员恢复 Runbook

目标演练 **Not Tested**。P0-02C 的 [CLI 操作](../p0-02c-mvp-recovery/02-admin-recovery-cli.md)及[隔离结果](../p0-02c-mvp-recovery/06-test-evidence.md)可复用。以下命令仅供获准的目标等效 Linux 实例，由本机管理员执行。真实生产实例禁止直接造故障。

1. 保留合成事件、unit 状态、原 latch 和日志。用 `sudo /usr/bin/python3 /opt/forge-media-worker/qualification/admin_recovery.py inspect` 记录状态与原因，核对检查前后归档和 latch 指纹一致。
2. 在授权构造的场景验证活动 decoder、残留 UID 进程、API 未排空和监控不可信各自被拒绝。目标无法安全构造时保留 Not Tested，由评审核对目标等效配置和历史隔离证据。
3. 值班负责人从入口排空相关流量，等待事务结束，按目标服务管理器停止专用 API 并记录该实例全部副本。systemd 装配可只读使用 `systemctl show "$API_UNIT" -p ActiveState -p MainPID -p Restart -p NRestarts -p TriggeredBy` 和 `systemctl list-jobs --no-legend`。确认 socket/timer、编排器、健康自愈、部署控制器及外部守护均不会重新拉起 API。无法确认时停止恢复。
4. 核实专用 UID 无残留进程，叶组为空且已清理、相关事务无悬挂、监控可信且原限频窗口已过。以 CLI 的 Safe to Recover 作为提交恢复的必要结果。
5. 运行 `sudo /usr/bin/python3 /opt/forge-media-worker/qualification/admin_recovery.py recover --confirm` 一次。核对 Recovered、归档的 latch、审计 SHA-256、原事件 ID 和日志。未知回应时先查归档和日志；不删除 latch 或重置限频。
6. 按批准的顺序恢复 API 和流量，检查健康及固定版本，提交一份新合成图并同键重放。任一检查失败时保持图片停用、保留证据并交由指定负责人。

## 2026-11-17｜Mac 夹具实际结果

按既有正式装配制造了合成监控不确定事件。CLI 拒绝活跃 decoder、监控不可用、启动预算未到、残留 decoder UID 进程和仍有活动 API 的恢复。停止由夹具直接管理的 API 后，inspect 为 Safe to Recover，两个并行 recover 仅一次获准。已核对 latch 归档与原事件和审计 SHA-256 一致。恢复 API 后新请求 201、同键重放无新派发。[CLI 事件](evidence/mac-fixture.jsonl)

夹具 API 由测试进程管理，停止后无需处理自动重启。最终部署的 systemd／编排策略是否能持续阻止 API 拉起仍待确认。

收尾运行再次通过活动 decoder、活动 API、残留 UID、监控不确定和限频拒绝，以及并行 recover 仅一次归档、审计复核和新 Promotion/重放。证据见[本轮机器记录](evidence/closeout-fixture.jsonl)的 `admin.case`、`admin.concurrent`、`admin.audit`、`case:admin-recovered` 和 `admin.data`。正式部署需确认全部 API 副本与自动拉起机制。

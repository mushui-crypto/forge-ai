# P0-02C｜故障降级

正常 Worker 故障返回现有失败状态。确认 decoder 清理后循原规则自然释放 latch，允许人工再次提交。主 API、权限、既有版本和对象读能力独立于图片 Worker。

监控或清理不确定时留存 latch，新的危险派发被拒绝，业务 API 使用现有 503 路径。用户重试无解除隔离能力。符合 [CLI 检查](02-admin-recovery-cli.md) 后，由本机管理员执行恢复；恢复过程允许专用 API 有计划地短时停止。API 故障后的存活、业务只读可用和事务保护仍是必须验证的受控内测条件。

只考虑 L1 Personal 受控内测。PR-B2 有两次短窗口样本不足，仍标记 Not Verified。源代码未修改 cgroup 或 systemd 启动限制。HTTP、事务、权限与 AssetVersion 规则保持兼容。

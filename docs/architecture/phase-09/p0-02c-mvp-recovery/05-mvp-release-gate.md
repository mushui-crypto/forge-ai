# P0-02C MVP Limited Release Gate

范围为 L1 Personal / 小范围受控内测候选。旧 [P0-02B 门禁](../p0-02b-image-promotion/pr-b2/06-acceptance-matrix.md)及原始结论保持原记录。MVP Limited Release 为 **Pending Review**，Image Promotion 生产发布为 **Blocked**。

| 必须通过 | 隔离结果 | 证据 |
| --- | --- | --- |
| Worker 隔离 | Passed | 正式 systemd 叶组实际 cgroup OOM |
| API 故障后存活 | Passed | API 独立 supervisor、健康和授权读取 |
| 正常故障清理 | Passed | 叶组、PID 与 latch 终态核对 |
| 不确定故障安全锁定 | Passed | 监控故障和后续派发拒绝 |
| 管理员 CLI 安全恢复 | Passed | 检查、拒绝、API 停稳、并发确认与审计 |
| 数据完整性 | Passed | 隔离 PG 和 RustFS 的项目前后指纹 |
| Receipt 幂等 | Passed | 新请求后原键重放，无新增派发或业务写入 |
| AssetVersion 不可变 | Passed | 固定版本以及拒绝原地更新的回归 |
| 用户和项目权限 | Passed | 同项目角色及跨项目拒绝回归 |
| 固定版本读取 | Passed | 既有 AssetVersion 与合成对象读回 |
| 故障后新请求恢复 | Passed | CLI 恢复后的正式 decoder 请求返回 201 |

运行结果以 [本轮证据](06-test-evidence.md) 为准。正常故障允许图片请求短时 503。执行中取消、自动恢复、原生像素计算 OOM 注入和运维后台 Deferred；短窗口完整采样 Partial，保留原始缺口。

独立验收需核对超时边界 Unknown 的锁定频度、broker 断连后的 CLI 恢复、实际残留进程及目标部署条件。受控内测候选的价值在于隔离、失败关闭和可验证的人工作业边界。公开生产所需目标环境证据、故障窗口和自动化运维能力仍不足。

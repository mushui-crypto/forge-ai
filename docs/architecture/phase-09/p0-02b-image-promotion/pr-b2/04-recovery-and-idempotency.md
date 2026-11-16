# PR-B2｜清理、恢复与幂等

普通故障的核验路径是用 broker 终态确认叶组已删除，再核对 wrapper 和实际 decoder PID 不存在、latch 释放及同一 API 的健康状态。安全恢复使用原故障 Output、原请求内容与原 HTTP 幂等键，以及一个新合法 Output。直接 Image Promotion 的业务 Receipt 键沿用 Output ID。检查成功请求各自的版本和 Receipt 增量，随后对两个命令重放验证零新派发。对于监控不确定或启动不确定，沿用 broker 的持久 latch 和拒绝新 invocation 策略。细粒度状态和正式结果在[矩阵](03-formal-failure-matrix.md)。

## 授权恢复缺口

现有 `finish_isolation` 只在确认清理且监控可信时按既有规则释放 latch。故障后的 `monitor-regression.py` 有隔离资格环境中的人工演练，其中在停止 unit 并检查 PID 后直接删除 latch 文件。仓库未见正式、具明确授权身份和审计流程的 latch 释放命令。按本轮约束保留 latch，隔离容器退出后移除测试环境。该路径的授权恢复为 **Not Tested**。

后续最小方案应审查一个只对专用实例的显式运维操作，验证 broker 与 decoder 已停止、原 invocation 的叶组和 PID 已消失、监控恢复、证据已保留，记录操作人和结果。权限范围和操作流程应独立评审。

## 正式实测

普通 OOM、Crash、Timeout 均清理叶组和已观察进程并释放 latch。使用原 HTTP 键重提先前失败的 OOM Output 返回 201，新合法 Output 也返回 201；两次在同一未重启 API 上分别提交一个版本和一条收据。固定版本随后可读，API 重启后两个原键返回原版本，broker 派发数仍为 11。旧版本、材料与对象不变。重启安排在首次正常恢复之后，用于单独验证持久 Receipt。

监控不确定时完成物理退出，但保留 latch。后续请求在 broker 被拒绝，没有新 decoder invocation，业务和对象快照保持。HTTP 客户端主动取消后，当前 API 未把断开传播到 media socket，broker 依既有期限结束并完成清理。此传播限制需要正式评审后处理。

Broker 中断和启动限频各在全新正式隔离容器运行。broker 中断由 systemd 自动到期终止孤立 decoder，HTTP 503，原 latch 保留。限频故障在默认时间窗口结束并等待 10.5 秒后仍拒绝新 invocation。允许恢复需要同时满足限频预算可用与正式授权确认隔离状态；本轮未放宽限制或解除不确定 latch。

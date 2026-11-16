# PR-B2｜限制与风险

- **原生像素计算期间 OOM — Not Tested。** [decoder](../../../../../server/src/modules/workflow-runtime/image-decode.mjs) 先 await Sharp metadata，再创建 `toColourspace('srgb').raw()` 流，异步迭代获得原始字节。PR-B1 的测试 hook 位于 JS 收到首个 raw chunk 时。这个事件只证明输出阶段已开始，无法定位 libvips 原生计算的起止。可行路径是仅在隔离测试镜像做原生 decode/评估入口与退出跟踪，结合唯一 decoder PID、受控输入、内核事件与同一时钟验证 OOM 位于原生区间。应先确认调试符号、探针精度及权限，再独立评审。冻结限额与生产 decoder 安全规则沿用。
- **故障窗口。** 采样周期、响应耗时与 broker 清理速度共同决定覆盖；50 ms 默认值保留。即使总成功率 100%，窗口漏采仍作为证据缺口。内核 printk 精度为微秒，跨源是否同钟由同 boot ID 和可排序边界验证；证据不支持跨主机直接比较。
- **授权 latch 复位。** 正式脚本库缺具权限与审计的恢复入口。现有资格演练中的直接文件删除不适用于本轮验收。详见 [恢复审计](04-recovery-and-idempotency.md)。
- **故障分类。** HTTP 客户端断开和上游 socket 故障的日志能力不同。未知终态保留 Unknown 或缺失值。应用 503 无法单独用于鉴别 OOM。
- **可迁移性。** 测试镜像、启动限频和资源测量均基于本轮 Docker LinuxKit。发布目标机的内核日志路径、精确采样条件和运维权限待独立复核。
- **Broker 截止边界。** 一轮 B1 回归在接近 30 秒时遇到 systemd 状态采集失败，记录 Unknown 并保留 latch。主矩阵的明确 broker Timeout 已实测，但两种边界结果须同时考虑。重新分派该分类或改变 latch 释放条件会涉及生产故障策略，应先独立评审。

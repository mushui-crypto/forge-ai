# P0-02C｜现状审计

基线 PR #29 已合并为 `d14ca0badcfc448e6cef7d784d79a6ddf5c6409e`，[main CI](https://github.com/mushui-crypto/forge-ai/actions/runs/43891479488) 通过。[PR-B2 矩阵](../p0-02b-image-promotion/pr-b2/06-acceptance-matrix.md)保留生产门禁和原始结论。

Broker 串行处理 Unix socket 请求，在启动 decoder 前创建持久 latch。确认叶组与已观察 PID 均消失且监控可信时释放。启动结果未知、监控失败和清理不确定时保留。systemd 提供 PID、Invocation ID 与资源边界，重启的 broker 仍遇到原 latch。既有资格脚本直接移除 latch 的演练不具备正式恢复互斥。

Image Promotion 是同步 HTTP，资产化控件提交后禁用再次提交，未提供执行中取消按钮，也没有可安全取消的持久待派发任务。HTTP 中断不传到媒体 socket，原请求可继续且 POST 收据持久化。重新进入后可通过已有 Output 的已保存资产状态重读已提交结果，未确认的连接不代表后台失败或已取消。工作流的现有 Run 取消是另一项产品能力，保留其 API 和真实状态。

现有图片资产化错误分别映射 Busy、Unavailable、Timeout、Quarantined 和 Rejected，部分提示使用内部术语或把超时直接表述为重试。普通 Workflow 生成失败与 Promotion 错误独立。

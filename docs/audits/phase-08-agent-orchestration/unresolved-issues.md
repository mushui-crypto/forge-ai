# Unresolved Issues

1. **供应商成本**：TokenBox 响应没有返回费用/价格字段，当前没有可靠成本计算口径，故费用保持未报告。
2. **真实 TokenBox 中断与双标签**：本轮未刻意中断正在等待供应商的调用，也未在两个标签上发起真实 TokenBox 请求，以避免重复计费。Unknown 不会自动重放；双标签和刷新路径由既有 Chrome E1 回归及 P08 Service 测试覆盖。
3. **Agent Request Changes 后的内容编辑**：审核请求修改时进入 `needs_revision`，需要负责人通过 Workflow Studio 更新/再生成步骤；模型不会自动编造或自行提交修改内容。
4. **后台持续运行**：没有后台 Worker；Agent/Workflow 页面关闭后不会后台继续推进。
5. **严格 JSON Schema 边界**：首个 Agent 决策参数 Schema 形状收到 TokenBox HTTP 400；已改用 strict 固定字段 Schema 并通过真实后续请求验证。未来增加 Tool 参数字段时需要同步更新该固定字段 Schema 与 Registry。

旧密钥没有写入报告或浏览器代码。用户先前确认旧 Key 未撤销并明确取消该前置条件；本轮不声称密钥已轮换。P09 未启动。

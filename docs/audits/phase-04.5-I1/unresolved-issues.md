# I1 遗留与边界

无阻断 I1 当前 Mock Runtime 生产流程验收的未解决问题。

当前为浏览器本地正式 Service 数据闭环及 Mock 执行器，不是已接入真实 AI 的线上生产系统。无后台 Worker、云端/引擎构建、会员支付等能力。下载触发不能保证用户最终保存结果，IndexedDB 可被清除或逐出。

独立生成 Run 成功后，审核必须创建单独审核任务/Run；不能复活成功 Run。测试及页面均遵守此冻结状态语义。

保留 Dashboard/Community 展示及历史工具，未扩大清理范围。I1 完成后停止，等待用户验收；不启动 I2/Provider，不调用 Notion。

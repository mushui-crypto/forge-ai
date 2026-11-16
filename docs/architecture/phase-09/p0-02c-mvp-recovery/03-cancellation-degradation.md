# P0-02C｜图片资产化取消降级

| 状态 | 行为 |
| --- | --- |
| Pending | 同步图片资产化未开放可安全取消的独立排队任务。 |
| Running | 沿用禁用重复提交；无强制取消入口；显示“任务正在处理中，暂不支持取消。” |
| Succeeded / Failed | 无取消操作。 |
| Timeout | 沿用现有 Worker 截止时间，引导先检查结果。 |

关闭页面和断开 HTTP 不会被标记为 Worker 已取消。现有执行和事务可继续，服务端也不会自动重新派发。直接 Output 保存沿用 PostgreSQL 持久 Receipt、按 Output 检查已保存资产和连接结果待确认。

Image Output Card 在同一浏览器会话按用户与固定路径保留未确认命令。重开弹窗可使用原请求继续，复用原请求体和 key；已有卡片 Receipt 返回原版本。确认成功后清除浏览器意图。文本资产化和独立 Workflow Run 的既有取消契约保持原有交互。跨浏览器会话的命令恢复未在本轮实现。

Busy 提示稍后重试。Unavailable 与 Quarantined 同用“图片处理服务暂时不可用，请稍后重试。”Timeout 提醒先检查任务结果。保留已有 alert/status、键盘和窄屏布局；图片错误不暴露内部隔离标识。

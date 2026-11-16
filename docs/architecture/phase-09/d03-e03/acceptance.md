# D03-E03 验收矩阵

| 条目 | 验证 |
|---|---|
| 创建、列表、详情、来源版本 | E03 HTTP 专项，经现有 Registry 和隔离 Adapter 保存，读取原 before/after 和 Workflow 绑定 |
| 幂等、并发、重启 | 两个独立 API 实例，持久化成功收据回读，无额外派发 |
| 提交前回滚、提交确认丢失、模型结果未知 | 注入 COMMIT 前失败及 COMMIT 后 ACK 丢失，核对行和收据；模型超时不重派 |
| 进程异常退出与缓存 | 测试进程在 Fixture 派发后被 SIGKILL；原键留 Reserved。推进时钟跨过 E02 缓存时限，持久结果仍可回读 |
| 访问范围及异常 | 未登录、Viewer、Owner、Editor、撤权、跨项目、身份伪造、非法 DAG、提示词注入、已归档 Workflow |
| 分页与不可变历史 | 22 条通过真实生成路径写入，验证两页无重复；重复 ID 触发既有约束，草稿修改和归档后差异不变 |
| 无越界写入 | 检查 Draft 与版本、Workflow Run、AssetVersion 和成功收据 |
| 浏览器、回归、工程验证 | 详见[测试结果](test-results.md) |

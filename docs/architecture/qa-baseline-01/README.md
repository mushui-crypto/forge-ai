# QA-BASELINE-01

在安装依赖并启动项目的隔离测试 PostgreSQL 后运行 `npm test`。迁移测试使用 Git、tar 和当前项目安装的 Node 依赖，在系统临时目录恢复历史服务端和客户端源码。浅克隆缺少对象时从 origin 获取固定 SHA。历史夹具继续限制数据库为本机测试实例。运行需要可用的 Git 对象或可访问的 origin。

| 用例 | 迁移前数据库 | 固定提交 |
| --- | --- | --- |
| D03-A | 024 | 42d1bdca5eee1360959ebe53a514d7768f27e62a |
| D03-B | 025 | e21252a2e5997e46af164d00269c29658f988213 |
| D03-C | 031 | fff8fdc2b58f3187342280c811d8a4254de5fff7 |
| D03-D | 032 | 0fcf47dfd687963b8f6bddd693b52b1aaf6ee4c6 |

旧测试在读取开发者提供的目录时终止。恢复历史版本后，原有 DDL 冲突注入、事务回滚、幂等升级、数据与旧 API 断言全部执行。更新了预期迁移账本的末项 044。历史 SQL 没有改动。

P08.5-D 的模拟 Provider 现在检查发给模型的原问题、项目 ID 和知识正文。适配器在 user 消息中分别序列化 prompt 和不受信任的 context；检索受 actor 白名单、项目访问与任务上下文约束。原断言错误地在 context 内寻找用户问题。检索路径、来源及私有正文不进入 Trace 的原断言仍执行。

D4-R2 的产品合同使用已验证的产物计数生成交付回执，模型摘要必须返回 image、text、candidates 和 next。更新了夹具的旧英文自由文本响应与 UI 回执断言。用例核对画布内实际保存的文本、三条模型 Invocation、未知用量及重复请求后 Worker 取件数为零，还逐条比对重放前后的 Invocation。

## 测试结果

全仓 801 项，789 通过、12 跳过、0 失败。加强重放断言后单独复跑 D4-R2 通过。所有模型响应均由夹具提供。

| 跳过数 | 用例与触发条件 |
| --- | --- |
| 3 | G01-B2、G01-B3、G02-B 直接读取 DATABASE_URL_TEST，本次全仓命令未导出该变量 |
| 2 | P0-03A 与 P09-D 分别需要 FORGE_P003A_FIXTURE_DATABASE、FORGE_P09D_FIXTURE_DATABASE 专用测试数据库 |
| 3 | W01、W02、W03 分别需要 FORGE_W01_FIXTURE_DATABASE、FORGE_W02_FIXTURE_DATABASE、FORGE_W03_FIXTURE_DATABASE |
| 2 | Workflow Output Phase B/C 分别需要全新的 FORGE_OUTPUT_PHASE_B_FIXTURE_DATABASE 和 FORGE_OUTPUT_PHASE_C_FIXTURE_DATABASE |
| 2 | D1 解码器负例及 PNG/JPEG 私有存储发布子用例要求可验证的解码隔离，本机未满足该运行条件 |

这些结果记录默认全仓命令的覆盖范围。条件性跳过维持独立计数。

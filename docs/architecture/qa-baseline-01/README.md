# QA-BASELINE-01

在安装依赖并启动项目的隔离测试 PostgreSQL 后运行 `npm test`。迁移测试使用 Git、tar 和当前项目安装的 Node 依赖，在系统临时目录恢复历史服务端和客户端源码。浅克隆缺少对象时从 origin 获取固定 SHA。历史夹具继续限制数据库为本机测试实例。运行需要可用的 Git 对象或可访问的 origin。

| 用例 | 迁移前数据库 | 固定提交 |
| --- | --- | --- |
| D03-A | 024 | 42d1bdca5eee1360959ebe53a514d7768f27e62a |
| D03-B | 025 | e21252a2e5997e46af164d00269c29658f988213 |
| D03-C | 031 | fff8fdc2b58f3187342280c811d8a4254de5fff7 |
| D03-D | 032 | 0fcf47dfd687963b8f6bddd693b52b1aaf6ee4c6 |

旧测试在读取开发者提供的目录时终止。恢复历史版本后，原有 DDL 冲突注入、事务回滚、幂等升级、数据与旧 API 断言全部执行。更新了预期迁移账本的末项 044。历史 SQL 没有改动。

P08.5-D 使用真实 TokenBoxAdapter 与模拟 HTTP 流。测试在发出的请求体内核对 system/user 角色、原问题、项目 ID 和知识正文。适配器在 user 消息中分别序列化 prompt 和不受信任的 context；检索受 actor 白名单、项目访问与任务上下文约束。原断言错误地在 context 内寻找用户问题。检索路径、来源及私有正文不进入 Trace 的原断言仍执行。

D4-R2 的产品合同使用已验证的产物计数生成交付回执，模型摘要必须返回 image、text、candidates 和 next。更新了夹具的旧英文自由文本响应与 UI 回执断言。用例核对画布内实际保存的文本、三条模型 Invocation、未知用量及重复请求后 Worker 取件数为零，还逐条比对重放前后的 Invocation。

## 测试结果

全仓 801 项，789 通过、12 跳过、0 失败。D4-R2 重放断言及 P08.5-D 的 HTTP 请求体断言均已单独复跑通过。所有模型响应均由夹具提供。

| 跳过数 | 用例与触发条件 |
| --- | --- |
| 3 | G01-B2、G01-B3、G02-B 直接读取 DATABASE_URL_TEST，本次全仓命令未导出该变量 |
| 2 | P0-03A 与 P09-D 分别需要 FORGE_P003A_FIXTURE_DATABASE、FORGE_P09D_FIXTURE_DATABASE 专用测试数据库 |
| 3 | W01、W02、W03 分别需要 FORGE_W01_FIXTURE_DATABASE、FORGE_W02_FIXTURE_DATABASE、FORGE_W03_FIXTURE_DATABASE |
| 2 | Workflow Output Phase B/C 分别需要全新的 FORGE_OUTPUT_PHASE_B_FIXTURE_DATABASE 和 FORGE_OUTPUT_PHASE_C_FIXTURE_DATABASE |
| 2 | D1 解码器负例及 PNG/JPEG 私有存储发布子用例要求可验证的解码隔离，本机未满足该运行条件 |

这些结果记录默认全仓命令的覆盖范围。条件性跳过维持独立计数。

## 隔离数据库补测

为默认命令未启用的套件提供本地测试连接或独立新数据库，运行环境显式设为 test，模型使用夹具。首次仅设置数据库时，W01/W02/W03 的环境保护断言拒绝运行，补齐 NODE_ENV 后复测通过。

| 套件 | 补测结果 |
| --- | --- |
| 两项 Trace、G02-B | 3 通过 |
| W01 / W02 / W03 | 分别 4、2、2 项通过。W02 的上传子用例因未配置本地 S3 跳过 |
| Workflow Output Phase B | 13 通过，3 个要求委派 Linux cgroup v2 的媒体子用例条件性跳过 |
| Workflow Output Phase C | 新数据库和真实 Chrome 补测为 1 通过、2 失败。编辑器重开后未在等待期限内观察到已保存的图片分辨率，随后未找到可操作的“生成结果类型”控件。属于已启用套件的实际失败，原因待定位 |
| P09-D | 提供新数据库后实际运行失败。首个图片 Workflow 请求返回 503 WORKFLOW_MEDIA_UNAVAILABLE，预期 202。父用例 45 秒到期，此次共 10 失败、2 取消。当前主机缺少可验证的媒体解码隔离，后续子用例不能据此判定通过 |
| P0-03A、D1 及 PNG/JPEG 发布 | P0-03A 在初始化时强制检查同一解码隔离，另外两项显式条件性跳过。本机没有取得这三项的通过结果 |

这些补测单独计数。P09-D 仍需在已配置媒体隔离的 Linux 测试环境复核。本次保留其保护机制与所有断言。

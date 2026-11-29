# CORS 配置 owner ADR

日期：2026-11-29。状态：本地实施，待独立审查。

实施基线 76fc7b3；复核远端 main 已推进至 ac15aee（Item29/30），本批业务配置文件无上游变化，CI 接线保留上游新增步骤。

## 决定

CORS_ORIGINS 的语法与缺省行为由 config/env.ts 的 parseOrigins 唯一定义。Storage factory 接收窄 ReadonlySet 参数；HTTP business router、启动的 derivative/deletion storage 、Workflow scheduler 与 Agent runner 从 ServerConfig.corsOrigins 传入。S3 凭据仍在 storage factory，显式 S3StorageConfig 构造不变。

未传参数的独立 Worker/读取工具使用同一 parseOrigins，避免强迫非 HTTP 模块加载所有身份/端口配置。保留 factory 无参数合同；缺失 S3 配置仍返回 null。已核对 index、business-router、agent runner、scheduler、workflow api、output-reader、production fixture，以及 asset-production/model-safety/live-acceptance 脚本。历史 scripts/fixtures/*.ts.txt 保持冻结。

## 行为与理由

合法 HTTP origins 的校验不变：仅完整 HTTP(S) origin，无路径/凭据。开发缺省与仅空白都解析为四个 localhost origins；过去 S3 对空白得到空数组，现与 API 对齐。重复 origin 按 Set 去重。生产缺省/空白仍拒绝；独立 storage factory 在 S3 配置齐备时也应用这一拒绝，避免绕开启动校验。无效 origin 不再由存储传给 SDK 后才失败。显式传入 resolved set 优先于全局环境，以支持隔离注入。

## 验证

scripts/storage-cors-contract.test.mjs：fake S3Client 捕获真实 PutBucketCorsCommand，并启动真实 API handler 比对响应 origin；无云网络，无生产桶。覆盖默认/空白/单多 origin/显式覆盖/生产拒绝及非法输入。CI 单独接入此测试。npm run typecheck、npm run lint、npm run build 全部通过；精准 resource/project-trace/canvas-output 回归 7/7 通过（797 对请求），CORS 测试 2/2 通过。不涉及数据库 schema、依赖、前端公开变量或发布策略。

## 独立任务池

HTTP logRequest 未匹配 route 原样写 pathname 的问题另批处理，建立有限 route 模板与未知路径固定值门禁；本批不改日志。日志保留/访问控制及 usage ledger 权威仍须产品决策。

真实存储验证：本机新建独立 RustFS 容器与 item32-isolated 桶，factory 显式传入两个 example origins，ensureBucket 后通过 GetBucketCorsCommand 读回完全一致；测试容器及匿名卷已删除，未访问既有桶。最终组合测试 9/9 通过，日志 /tmp/item32-final-tests.log；类型、Lint、构建日志分别为 /tmp/item32-final-{typecheck,lint,build}.log，RustFS 结果 /tmp/item32-rustfs.log。lockfile 运行前后 shasum 一致。

## Batch fixture 初始化修复（Item37）

`pp-v11-batch.test.mjs` 在构造 Server/Storage adapter 前提供合法初始 origin，随后保留动态测试 origin 的授权。原先空 Set 在 adapter 构造时被复制，稍后添加 origin 无法更新存储配置，真实 RustFS PutBucketCors 返回 MalformedXML，并被事务错误包装为 PersistenceError。只改 fixture 配置，不改产品空集合政策、parseOrigins 或存储断言。

原合同在隔离 PG 补验为 3 项 2 通过 1 失败；仅补初始 origin 后两文件 3/3 通过、0 skip，包含真实 S3 图片与 Skill 路径。Review/Proposal/Production 两候选仍无合并收益，本修复不统一领域模型。

固化修复在独占 Docker 内部网络的 PostgreSQL 17、固定 digest RustFS、Node22 Linux 容器运行原两文件，无 loader：3 tests/3 pass/0 fail/0 skip（18.9秒）。沿既有 Linux 验收装配仅选择这两文件；并非全套 Linux 媒体验收。数据库 readiness、S3 health、cgroup v2 与零发布端口已核验，退出清理容器和网络。

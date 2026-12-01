# Item 72 制作计划收据与提案血缘的 JSON 字节合约

基线为 2026-12-01 拉取的 main `66d287e476cca4e690cfce738a62db7dba8676f1`，包含 PR131–141。扫描入口包括 package.json 的 API、Worker、回归脚本，server/src、前端 src、inventory 17/24–34 及源文件引用。

## 候选与取舍

1. 制作计划命令收据与提案血缘。service 与 lineage 都给 JSON.stringify 传入递归排序的 replacer。前者的数据跨请求和版本持久化，后者给提案应用前后快照生成指纹。两份实现可用同一组原始字节验证，且 service 已经依赖 lineage，选入本批。
2. Workflow 的 execution-read-model.stable 编码列表游标的筛选条件，snapshot-integrity 的 canonical 编码执行快照。两者手动拼接对象键，数字键顺序和 undefined 字段有别于制作计划。下一批建议先冻结已有游标与历史快照哈希，验证这两个 Workflow 调用方能否共用域内编码。
3. 前端读取和写入恢复按 inventory/34 保留 GET 中断与写入收据的分类。改变写请求重试需要提交是否已成功的独立证据。工具链 phase09-regression 的源码、Node 上下文和按 exitCode 恢复记录分别服务于 checkpoint，缺少必跑子项被错误跳过的新反例。两者均留在既有任务池。

## 调用方与 Deletion Test

保留 lineage.ts 的 fingerprint 给 proposal-decisions 的 beforeFingerprint / appliedFingerprint，并给已依赖它的 service 提供 canonicalPlanJson。detail 比较已确认 brief，command 计算收据键及 payloadHash、构造事务咨询锁文本，并在发布前比较 brief。freezeRevisionLineage 比较提案任务与最终任务。旧 service 编码函数和两处内联哈希已删除，两个调用模块共同使用唯一的排序实现。

删除排序会让相同内容因对象的插入顺序产生不同的收据和提案指纹。定向移除排序，两项新断言均失败，还原后 2/2 通过。Board、Batch、TaskReview 直接哈希 JSON.stringify 的原始顺序，套用此排序可能改变既有收据。共享 value-identity 逐键拼接，含数字键或缺失值时生成不同文本。保留各自的字节契约。

## 验证

- 在旧代码运行 D03-A Production Plans、E04 Decisions、E05 Lineage，3/3 通过。相同主机与候选执行相同文件仍为 3/3，均零跳过。每个测试创建临时 PostgreSQL 数据库，真实 HTTP 检查创建并发重放、冲突、需求确认、提案应用及修订冻结。D03-A 使用本地 S3 兼容服务。
- 新增 production-plan-identity.test.mjs 在旧代码和候选分别 2/2 通过。以明确的历史 JSON 文本核对摘要、锁参数、收据查找和重放，覆盖嵌套字段重排、数字键、Unicode、对象与数组中的 undefined。收据字节测试使用 journal 替身，数据库行为由上述三组测试覆盖。
- typecheck、lint、生产构建和 Item29 依赖检查通过。依赖检查报告 711 个节点、4762 条引用、0 诊断。此次限定本地测试未覆盖全库、完整 Linux 媒体验收、生产历史数据或真实模型。回滚此提交即可恢复旧实现，数据格式无需迁移。

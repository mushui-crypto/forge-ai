# Workflow 任务重放与创建的事务入口

基线 13d1d2b。普通 Workflow 和画布 Output 的 API 都先调用 findExisting，未命中才分别进入 createExecutionJob 或 createCanvasOutputJob，后两者共用 createJob。早期查询和最终写入分属不同事务：其间可能创建同键任务、权限变化或会话失效。历史 e69626d 已用 PostgreSQL advisory lock 串行化同项目/actor/键；私有画布后来增加了会话要求。创建结果、快照、历史任务行、请求指纹与重放响应均不迁移。

两处事务原本各自锁幂等键、比对 actor、检查并锁活跃会话和用户、检查项目权限，再查旧任务。方案一只保留 API 早查，无法保护两事务之间的变化；仅在创建时检查又会让重放走不同授权路径。保留两份 SQL 复制则每次权限改动都必须同步。采用方案二：两处仍分别在原事务内执行这段顺序，由 persistence 内的 lockAndFindWorkflowJob 实现。查询条件、锁顺序和请求次数不变。调用方分别处理“无任务”、指纹冲突和创建；未传会话的既有内部调用仍执行 authorizeWorkflowActor，私有画布的会话要求不变。删除共享函数将恢复两份同顺序的查询，或迫使 HTTP/准备回调承担数据库锁；不新增通用权限服务。

取消已有任务使用另一种事务，按已有 execution 和 revision 工作，没有幂等键查任务的需求；认证失败直接返回 401 而不是持久层错误。IdentityService.lockActiveSession 本身只锁会话；这里锁用户及会话，authorizeWorkflowActor 还会锁项目和检查成员；不能按相似 SQL 合并这些边界。其他授权场景暂不推广本实现。

隔离 PG16.14 / 54347，46 条迁移至 051。新增 B02 用例在 createExecutionJob 的业务回调中用第二个连接分别 FOR UPDATE NOWAIT，验证会话、用户都被锁（55P03）；随后撤销同一会话，以实际旧任务键检查两入口均先拒绝失效会话。旧实现加新断言 B02：39/39。候选与两次变异还原后均运行：

    DATABASE_URL_TEST=<本批实例> node --experimental-strip-types --test --test-concurrency=1 scripts/p09-b02-persistence.test.mjs scripts/p09-b03-execution-api.test.mjs scripts/p09-b04-scheduler.test.mjs

131 通过、0 失败、0 跳过，包含 HTTP 并发同键创建、重放、取消和后台恢复。只锁用户而去掉会话锁，NOWAIT 断言失败；删除 revoked_at 过滤，旧键重放返回指纹冲突而非认证错误，断言失败。两种变异各 37 通过、2 失败（含父测试）、0 跳过。typecheck、lint、生产构建通过。检查的是整个事务持有的锁，不声称分别证明两个 SQL 对用户锁的贡献。未枚举全部并发/死锁顺序，未重跑私有画布全套浏览器、Linux 或生产存量库。本批停在独立复审点。其他 API DTO、跨请求日志关联及 UI/工具链剩余范围仍需另案调查。

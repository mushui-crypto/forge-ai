# P04.5-B01 实施报告

日期：2026-11-08。依据冻结的 08–12 契约和本阶段授权；本阶段不替换业务存储。08–12 文档中关于「等待最终确认」的历史状态文字未被改写，用户本轮已明确冻结并授权 B01。

## 已实现

- `src/infrastructure/result/result.ts`：契约错误码、Result / AsyncResult / Commit、成功和失败构造、异步异常边界。原始异常只保存在私有 WeakMap，不出现在结果或序列化对象；开发诊断只暴露安全的异常类别，不输出异常消息或敏感输入。`retryable` 由错误情景明确设置。
- `src/infrastructure/validation/scope-validator.ts`：运行时检查 scope、CommandReceipt、ProjectCommandOperation、AssetOperationReceipt 和 MaterialPinReceipt 的项目归属；只验证作用域，不假装完成完整记录 schema 或跨 Repository 外键验证。
- `src/infrastructure/identity/id-generator.ts`：调用 `crypto.randomUUID()` 生成并核验 v4 候选，material 用 UUID 原文，其他用契约 namespace 前缀；不写存储、不声称已分配。
- `src/infrastructure/concurrency/lock-manager.ts`、`lock-types.ts`、`runtime/write-guard.ts`：Web Locks 上的项目锁、独立全局目录锁、超时、显式上下文复用与 Guard。上下文由私有 WeakMap 管理；将上下文传给受控嵌套调用，异步写入之前每次重新检查。
- 自动测试 `scripts/infrastructure.test.mjs` 和独立 Chrome 测试 `scripts/infrastructure-browser.mjs`。浏览器测试使用临时配置、临时同源服务和空白测试页，结束后删除配置，不加载原业务页面或用户浏览器配置。

后续调用方式：先通过 `createLockManager()` 创建管理器，在 `withProjectLock(projectId, callback, {operationId})` 的回调中持有 context；受控嵌套调用通过 `{context}` 传递它，在每次实际写入前调用 `requireWrite(manager.guard, context, {kind:'project', projectId})` 并处理 Result。新项目创建先调用 `withGlobalDirectoryLock`，再携带 context 取得项目锁；涉及全局目录的写入也须检查 global scope。该说明是未来接入约束，当前没有新增业务写入。

## 接口与未来阶段

`identity/id-types.ts` 的完整 IdGenerator 是类型接口；本阶段仅有 CandidateGenerator 实现。allocate、isAllocated、lookupAllocation、mapLegacy、lookupLegacy、唯一索引、持久化操作日志和恢复回执均未实现。没有新建 IndexedDB 或临时 localStorage 注册表，也未接入或修改旧业务数据结构、页面或业务存储。冻结文档定义的新 Repository / Service 仍未接入。

项目创建时的全局锁 → 项目锁顺序可用；实际项目创建、注册表分配与跨存储恢复仍属后续阶段。新 Guard 为可调用基础设施，不自动接管旧 UI / Service；不得将当前系统宣称为全面单写者安全。

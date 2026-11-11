# 未解决问题与阶段边界

1. **C3/C4 阶段边界冲突：** C3 要求覆盖 Canvas、Asset、Task/Agent、Workflow、Review、Export 业务 API；当前仅有本地 Service/Repository。P08.5 架构路线将 Server Project API 与 API Port 明确列入 C4，同时 C3 明确禁止全面 API 接入。要完成全量 C3 IDOR 验收，必须先由产品负责人确认最小 Server API 试点边界或调整阶段契约。当前不擅自做 C4。
2. 通用 `authorizeScopedResource` 只在未来 Controller 显式调用时生效；未做 Local Service Graph 包装。
3. `SecurityAuditService`/migration 已有，但未统一接入 C1/C2 事件；C2 业务规则未修改。
4. 撤权与高风险业务写入的同事务并发策略，需在对应 Server 写 API 实现时按操作定义并发线性化点。
5. 全量 Chrome IDOR、真实 PostgreSQL 业务领域访问控制、文件下载隔离和 Local Mode 全场景回归未覆盖。

没有改动冻结 C1/C2 合约。建议最小 ADR 只决策：C3 是否允许增加只读/低风险 Server 业务路由作为授权验证对象；暂不授权全 Service Graph 移植。

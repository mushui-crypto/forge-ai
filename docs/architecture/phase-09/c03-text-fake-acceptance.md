# C03-ENG Text Fake 闭环｜2026-11-13

> C03 Development Acceptance **Accepted / Closed**，同 Run Chrome 5/5。预置可执行 v2 Definition，正式 UI 从 Canvas 绑定开始。E1-B / Review 继续 Deferred，生产发布 Blocked。 [C03 最终验收](c03-final-development-review.md)。下方复审与原记录保留为历史。

> **C03 复审（2026-11-13）：** C03-ENG 以固定版本 Text 非审核导出为当前交付范围。E1-B / Review **Deferred**，事后审核、Approved 和 Review ID 作为交付前置均 **Superseded**。Text API/PG 闭环通过，C03 保持开放，待确认 v2 入口并补同 Run Chrome 串联。 见 [C03 最终开发验收复审](c03-final-development-review.md)。下文相关旧门禁保留为历史。

**Pass / Partial Evidence**。现有隔离 PostgreSQL、正式项目 HTTP API 和 test-only Fake Worker 上，单一 Run 完成 Canvas → Workflow → 已提交 Output → Text Promotion → 固定 AssetVersion → E1-A UTF-8 下载。执行器产生模拟 Text，Output、Receipt、版本、引用和 Export 由正式业务服务持久化，保留 Simulation 来源。 [测试](../../../scripts/p09-c03-text.test.mjs) · [跨域标识与摘要](c03-text-evidence-2026-11-13.json)

| 检查 | 实际结果 |
| --- | --- |
| Canvas 与 Workflow | 从 Canvas 执行入口启动，核对绑定对象、Definition ID、固定 revision 与实际 Execution。现行 Run 快照没有独立 Canvas 来源字段，关联由启动请求和绑定证明。 |
| Output 与 Promotion | 从正式 Content API 读原文，核对 Execution、TaskRun、Batch、NodeRun、Attempt 与 Output。Viewer 写入拒绝。Owner 经正式 Promotion 创建一条 Receipt 和一个 AssetVersion，原 Run 保持一致。 |
| 固定版本 | 以 Canvas PATCH 写入固定版本引用，Export 请求显式固定该版本。通过 Repository 在隔离夹具中将资产 head 推进至 v2 后，生成仍使用 v1。v2 只用于区分版本选择，复用原素材。 |
| 刷新与恢复 | API 换进程后重新读取 Canvas、Output 和 Export。重放原 Promotion 键返回同一结果，未新增收据或 Promotion 版本。该轮验证的是重新请求后的持久恢复，浏览器刷新行为复用 G03 证据。 |
| 下载一致性 | Output 原文、Material、Export 元数据及实际下载字节一致。UTF-8 文件 12 字节，SHA-256 为 `9eeea5662701c80d5afed8de8e464dff29c261c62bf87b02fc9e004bf3baf134`。下载头回指 Output、Receipt 和固定 v1，Simulation 为 true。 |

执行 `node --experimental-strip-types --test scripts/p09-c03-text.test.mjs`，最终 1 通过，0 失败，0 跳过。早期测试先将 Canvas 来源错误地断言在 Run 快照上，随后遇到夹具在 API 重启后仍返回旧地址。改为核对真实启动入口与绑定，修正夹具地址 getter 后通过。业务代码无变更。

完整 C03 保持开放。后续需要正式 Server 事后 Review、固定版本审批及适用的正式导出政策，并补完剩余 C03 工程场景。E1-B / Review 仍延期。图内 save-asset 独立待语义批准。D2 和真实 AI 另按既有依赖执行。建议下一项先确认 C03 完整交付所需的最小 E1-B / Review 范围与审批政策，再安排实现。 [C03 计划](c03-end-to-end-production-validation-plan.md)

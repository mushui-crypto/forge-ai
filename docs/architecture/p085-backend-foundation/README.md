# P08.5 Backend Foundation

审查基线：GitHub `main` / `origin/main` commit `df72c121e5339d498da73983a507057ef9a3cca3`（2026-11-10 刷新确认）。当前工作区另含未提交 P08 实现与审计文件；本文据此评估 P08，但将其标记为工作区证据，不称为 main 已发布能力。本文只给出方案，不代表产品批准了具体 API、迁移、认证或执行方案。

## 文档

- [架构审查](architecture-review.md)：当前能力、差距与复用判断。
- [前后端边界](frontend-backend-boundary.md)：模块归属与职责。
- [数据迁移计划](data-migration-plan.md)：IndexedDB 到 PostgreSQL 的保留式迁移。
- [Agent Runtime 迁移](agent-runtime-migration.md)：服务端执行、工具、安全恢复与用量。
- [API 合同草案](api-contract-draft.md)：HTTP 资源、命令和错误草案。
- [实施路线图](implementation-roadmap.md)：阶段顺序、交付物和验收标准。
- [风险登记](risk-register.md)：主要风险与控制建议。

## 结论摘要

目标方向沿用已批准决策：React + TypeScript 前端，Node.js + TypeScript 模块化单体，PostgreSQL，S3 兼容对象存储，TokenBox 首发；Redis 与独立 Worker 按负载需要分阶段引入。最小实施顺序建议为 **A 骨架 → B PostgreSQL/Repository → C 身份与权限 → E 对象存储 → D 持久化执行 Runtime**。E 与 D 的先后可在早期以轻量上传接口验证，但完整 Agent 执行依赖身份、数据库和素材引用；不要先做独立微服务或 Redis 集群。

核心迁移原则：保持本地 Demo 可用；云端使用显式模式和独立身份映射；迁移是可重入的复制/校验/切换流程，源 IndexedDB 在云端验收前不删除、不覆盖；资产版本与 Canvas 来源快照按原 ID 保留。现有业务契约继续是领域事实来源，API/SQL 是新的传输和持久化适配层，不借后端化之名改写 D1–I1 状态语义。

## 状态词汇

- **当前已有能力**：在指定源码、GitHub main 或工作区 P08 证据中可观察到的行为；范围会标明。
- **需要新增的能力**：完成 P08.5 必须开发的服务端能力。
- **架构建议**：供实施方案采用的技术与次序建议，尚非运行事实。
- **待产品决策**：需负责人确定的产品规则；实施对应能力前须冻结。

所有未明确标为“当前已有能力”的后端内容均为计划，不可当成已经上线或已部署。

# 风险登记

排序是实施前关注度，不是已发生事故。每条均包含风险与计划控制。

| 风险 | 影响 | 建议控制 | 验收证据/阶段 |
|---|---|---|---|
| IndexedDB 导入遗漏历史版本/Canvas 快照/引用 | 历史资产或来源不可追溯 | 全量 schema/FK/hash 预检；按原 ID 迁移；比对版本链/快照；失败不激活云端 | B/C 前 migration dry-run 报告；每类 source/target 计数与 hash |
| 源/目标 ID 碰撞、重复导入 | 错误覆盖已有云端数据 | `(migration_id,entity,source_id)` 唯一；相同 hash 幂等，不同 hash 停止冲突处理 | B 导入用重复与冲突样例验证 |
| 云端/本地分叉或双写不一致 | 用户看到旧数据、丢失更新 | 显式 Local/Cloud 模式；一次只设一个写权威；本地保留只读原件；不静默回滚云端状态 | C 的模式切换产品体验验收 |
| 跨项目/跨用户 IDOR | 资产、提示词或素材泄漏/篡改 | 默认拒绝；每个查询和命令都验证 membership + 资源 projectId；对象下载短期签名；跨租户测试 | C/E 安全验收 |
| 同一命令并发、重复 HTTP 回包 | 重复创建版本/重复执行或状态回退 | DB 唯一幂等键、canonical hash、expectedRevision、单事务 receipt；不靠内存锁 | B 并发重复请求与进程重启测试 |
| 外部模型请求结果未知/重复收费 | 费用翻倍、UI 错报成功 | 先写 pending Invocation；request ID/usage 入库；不确定结果 `outcome_unknown` 不自动重发；显式新 Run | D 在断网/进程 kill 场景验证 |
| 浏览器关闭后任务失联 | 用户任务永远停留 running | Job/lease/heartbeat 存 DB；执行不依赖 SSE 连接；重启抢占过期租约；状态 snapshot 重同步 | D 关闭浏览器与重启 worker 验收 |
| 多 worker 重复领取任务 | 重复模型调用/重复资产 | 行锁/条件租约 claim、lease owner/expiry、step 幂等 key；写状态需比对 attempt/revision | D 双 worker 压测/竞争测试 |
| 工具参数注入/越权 | Agent 越权读取、删除或覆盖内容 | 服务端 allowlist、严格 schema、固定 project scope、显式权限、只开放必要工具、工具结果脱敏 | D 每工具授权/畸形参数检查 |
| TaskRun/Workflow/Review 状态不一致 | 未审批继续执行或任务错误终态 | 复用既有 Service 状态机；DB 事务内完成同域状态同步；Job 仅管理运行元数据；恢复检查点 | B/D 现有 D1–I1 合同回归 |
| PostgreSQL 与 S3 无法原子提交 | DB 指向缺文件或孤儿文件 | 先 temporary object、校验，再 DB bind；outbox/saga 重试；引用检查后清理孤儿；不宣称跨系统事务 | E 注入上传/DB 故障验证 |
| 凭据、提示词或模型输出写日志 | 秘密泄漏、隐私违规 | secret allowlist；日志只写 request ID/status/耗时；Invocation 字段脱敏/引用；限制访问和留存 | A/D 日志和权限审核 |
| 直接复用浏览器 Service 引入 DOM/IndexedDB | Node 环境耦合与返工 | 领域契约与浏览器 adapter 分离；Node composition 编译边界验证；必要时最小接口提取 | A/B Node build 与边界检查 |
| 长任务无边界导致费用/资源失控 | 供应商费用与 worker 饱和 | 限制总步骤、单次超时、并发/用户速率、总预算；暂停/取消边界；需产品明确默认值 | D 上线前预算决策及限额验收 |
| 对象 URL 长期暴露或错误清理 | 越权取文件/历史版本损坏 | 服务端对象 key；短期签名 URL；Material pin/ref 检查；清理 dry-run 与审计 | E 权限/生命周期验收 |
| Journal/Invocation 过度保存 | 存储膨胀、隐私范围不清 | 定义字段、生命周期和删除/导出规则；大 payload 外置且加密；用量只保留供应商回报 | C/D 产品保留策略决策 |
| 本地已有未提交实现混淆基线 | 文档错误声称 P08 已进入 main | 标注 main SHA 和工作区证据；合并前复核 P08 commit 与验收报告 | 本文件审查基线；后续更新 README 日期/commit |

## 需要产品负责人确认

优先确认身份/成员角色、Local 项目导入与冲突、执行费用与后台继续规则、提示词/调用记录留存与可见性、文件限制与删除期限、Canvas 并发编辑规则。它们影响接口和数据生命周期，不适合由实现者默认为定。

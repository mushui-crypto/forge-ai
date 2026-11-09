# 下一阶段建议

## 当前三个主要架构缺口

1. **正式 Agent 与真实 Provider 断开。** AgentService 默认运行 MockAdapter；TokenBox AI Task Manager 是独立 UI 链。调用结果与 TaskRun / Journal 没有统一生命周期。
2. **没有 P05 ModelInvocation。** Gateway 用量只有内存记录，没有持久 TaskRun 关系、失败状态、恢复或成本账本。不能安全判定响应超时后是否应重试。
3. **真实图片没有落库闭环，Gateway 也缺生产保护。** Image response 未进入 MaterialStorage / AssetService；服务端没有用户授权、速率限制、费用硬上限或持久调用状态。

## P05–P09 剩余工作与依赖

| 顺序 | 阶段 | 最小剩余内容 | 依赖 |
|---|---|---|---|
| 1 | P05 | 在正式 TaskRun 体系内保存 Provider、Model、Invocation ID、Task/TaskRun 关联、输入输出引用、用量、费用字段、状态、开始/完成时间、错误和幂等/恢复标识。复用现有 Repository、Journal、Recovery。 | 先核对当前正式数据域，避免再造 `src/execution` 平行模型。 |
| 2 | P06 | 建一个正式 AI Application Service / 最小 Adapter 端口，由 AgentService 调用；MockAdapter 仍为默认和回归实现。把 Provider 特有请求留在 Adapter/Gateway。 | P05 与 P07 共用的最小 Invocation / Request / Result 契约。 |
| 3 | P07 | 确认凭据轮换；验证 TokenBox 分通道模型配置；把可分类错误、超时、取消、限额和持久用量接入正式调用记录。 | 需要 P05 记录和 P06 注入边界。真实生成必须显式启用，不能自动回退到生产模型。 |
| 4 | P08 | 先做单 Agent、单个受限工具循环：意图 → 结构化 Asset Specification → 用户确认 → TaskRun 执行 → Review 暂停/恢复。暂不扩大到 Skill/MCP/多 Agent。 | 依赖已可恢复的 P05 Run、P06 服务边界和 P07 真实 LLM。 |
| 5 | P09 | 接入一次真实 Image Generation；保存 Blob 到现有 MaterialStorage，使用 AssetService 建立版本，走 ReviewService 与 ExportService。 | 依赖前述状态/调用账本和一个可验证的图像存储路径。 |

## 可以并行的工作

- P05 ModelInvocation 字段盘点与 P06 最小调用端口设计可以并行讨论，但实现前要冻结双方依赖的最小 DTO，确保只建一个调用记录模型。
- 凭据轮换确认、Gateway 模拟上游测试与仓库路径脱敏可以并行；真实模型请求不能在轮换未确认前并行验证。
- P09 的响应转 Blob / 素材写入用现有材料做无供应商单测，可与 P05/P06 并行；端到端 AssetVersion 生产验收必须等 P07 和 P08 的 Invocation/TaskRun 契约稳定。

## 下一阶段最小 MVP

建议目标限定为：**用户输入一个创作意图，经结构化 LLM 形成 Asset Specification 并由用户确认，再调用一次 Image 模型，最终产生一个可审核、可导出的 AssetVersion。**

1. 在供应商后台确认 LLM 与 Image Key 均已轮换；本地继续使用服务端变量，先不启用生产环境共享访问。
2. 复用 P05 的 TaskRun、Journal 和 Recovery，记录每次真实模型请求；API 层提供每次只生成一张、用户确认后执行、默认不自动重试的成本门槛。
3. 用 TokenBox LLM 结构化输出填充现有资产规格字段，并在本地验证对象结构，再交用户确认。
4. 由 Image Adapter 发起一次请求，把返回图像实际落为 Blob，保存到 `MaterialStorage`；调用 `AssetService.create` / `appendVersion` 保存不可变版本。
5. 通过现有 ReviewService 审核和 ExportService 导出；刷新页面后应能按 Invocation / TaskRun / AssetVersion 追溯。
6. MockAdapter 保持默认/测试用途，与真实 TokenBox 通过同一最小业务边界可切换；本阶段不启用工具执行、多 Provider UI 或自建模型。

## 预计代码模块

`src/services/agent`、`src/services/task`、正式 Repository domain / `src/infrastructure/repository`、OperationJournal / Recovery、`src/ai`、`server/tokenbox-gateway.mjs`、`src/infrastructure/material/material-storage.ts`、`src/services/asset`、`src/services/review`、`src/services/export`、`src/agent` UI，以及 `scripts` 对应单测和浏览器验收。优先复用现有服务，不修改冻结契约或迁移用户数据。

## 测试与验收标准

- Mock 单测：请求/响应适配、结构化 Schema 拒绝、Provider Key / Model 分流、错误分类、取消/超时、限额、调用幂等和失败恢复。
- Service 集成：一条 TaskRun 关联一条或多条 ModelInvocation；成功/失败/取消均有终态；重复恢复不新增 AssetVersion；调用状态与费用/用量可追溯。
- 生产链路：单次真实 LLM + 单张真实 Image 生成；结果 Blob 的 hash/媒体类型/尺寸准确；AssetVersion、Review 与导出指向相同持久素材；浏览器刷新后数据仍在。
- 安全：Key 不出现在 Vite 包、浏览器存储或错误日志；跨项目不能读取 Invocation；同源以外无授权调用；预算或请求数超限会拒绝。
- CI：执行 `npm test`、typecheck、lint、production build；真实 API 验收单独手动触发，不放入每次 CI，以免无意扣费。


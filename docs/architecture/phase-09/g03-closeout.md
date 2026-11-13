# Phase 09 G03 确认与收尾修复｜2026-11-13

> **C03 复审（2026-11-13）：** C03-ENG 以固定版本 Text 非审核导出为当前交付范围。E1-B / Review **Deferred**，事后审核、Approved 和 Review ID 作为交付前置均 **Superseded**。Text API/PG 闭环通过，C03 保持开放，待确认 v2 入口并补同 Run Chrome 串联。 见 [C03 最终开发验收复审](c03-final-development-review.md)。下文相关旧门禁保留为历史。

产品确认 G03 非生产架构审查 **Accepted / Closed**。原报告保留为审查时的记录。发现项按本页跟踪，Phase 09 仍开放。 [原审查与代码证据](g03-architecture-review.md)

## P0 旧 AI 路由

旧 `/api/ai/*` 原由 Node Server 外层注册，早于 API-only 检查，Vite 也曾转发该路径。模型调用缺 Session / Membership 授权，usage 读取返回进程内跨项目记录。仓库未提供现行公网反向代理的路由规则，历史 Vultr 证据只覆盖 loopback API 与 SSH 转发。部署实例的公网可达性未核验。

已移除正式 Server 的 Gateway 装配与 Vite 转发。Node Server 对旧路径统一返回 404。Local Agent 界面移除了依赖旧入口的模型选项与实验工具，保留 Mock 和历史任务展示。Server Agent Runtime 继续经认证的项目入口调用现有服务端 Adapter。旧审计脚本的就绪探测改用正式 health。 [历史 Vultr 装配](d1-evidence/c02-04b-runtime/final-text-p0/README.md)

## Promotion P1

输出列表消费 API 的 cursor，支持逐页加载至末页，按 Output ID 合并去重。首屏和后续页共用加载、失败、重试和空结果状态。后续页失败保留已读取记录。切换项目或离开时取消当前读取。

Text 命令在发送前保存原键和名称，按登录用户、项目、Run 和 Output 隔离。页面刷新后，同一浏览器标签页显示待确认操作，用户点击「恢复保存」才会以原键和原请求内容重放。成功时恢复原服务端 Receipt 所指向的资产。主动点「新建资产」并提交才生成新键。标签页关闭后的会话存储寿命由浏览器决定。服务端 Text 同键重放及跨 API 重启机制沿用原实现。

## 定向验证

- 正式 Server 和 API-only 两种装配的 HTTP 测试 2/2 通过。6 个旧端点均返回 404，usage 无数据，监测到的上游调用为 0。测试未读取模型配置值。 [路由测试](../../../scripts/p09-g03-ai-route.test.mjs)
- Chrome 与隔离 PostgreSQL 9/9 通过。浏览器注入列表读取失败和分页边界，后续页数据及 Promotion POST 来自真实 API。测试让实际 POST 提交后丢弃响应，验证刷新未自动发 POST，手动恢复重放同一键及 payload，Receipt 和 AssetVersion 各保持一份。390 px 下显式新建产生独立的第二条 Receipt 和 AssetVersion。已有跨 API 重启幂等沿用 A 验收证据。 [Chrome 结果](g03-closeout-browser-results.json) · [浏览器测试](../../../scripts/p09-c02-04a-browser.mjs) · [A 验收](c02-04a-l2-acceptance.md)
- Typecheck、变更源文件 ESLint、生产构建和空白检查通过。本轮范围为定向验证。

## D1 开发验收复核

D1 保持 **Implementation Complete，整包未关闭**。可复用已有 JSON/Text/Boolean 提交、读取及已知结果恢复，DP-05 媒体 GET 适用权限和完整性，以及 DP-08 已覆盖的 Promotion 与固定版本引用切片。此次工作台恢复补充 Text 消费者证据。DP-01 新旧 Reader 的部署切换/回滚、DP-07 引用生命周期和 DP-08 未覆盖的交接范围仍须逐项核对适用证据。现有材料不足以关闭整个开发范围。开发缺口应按实际影响补证，生产隔离和恢复独立跟踪。 [D1 矩阵](d1-nonmedia-convergence.md) · [媒体 GET 补证](c02-04b-b1-final-gate-2026-11-13.md) · [A 验收](c02-04a-l2-acceptance.md)

## 剩余工作

| 项目 | 当前状态 |
| --- | --- |
| G03-01 至 G03-03 | **Development Accepted / Closed**。线上旧 AI 路由部署及代理核查独立 **Open / Not Verified**。 [最终复核](d1-final-development-review.md) |
| G03-04 至 G03-06 | Canvas 单次轮询一致性、首页旧资产源、Export/Review 读取耦合仍开放 |
| G03-07 / D2 | 等待 C03 Fake 及原有范围授权，届时复用服务端 Provider 能力 |
| G03-08 | 性能优化待分段测量 |
| D1 / GD-02 / C03 | 优先核对 D1 剩余开发证据与 C03 所需业务交接，按原 E1 与适用 D1/GD-02 前置推进 Fake 闭环 |
| E1-B / Review | 继续延期 |
| C02-04B / P09-F | B 开发 **Accepted / Closed**。生产发布 **Blocked**，P0-02 **Open**，decoder OOM 端到端恢复 **Not Verified** |

后续 D1 缺口及 C03 Text 子链路入口见 [最终复核](d1-final-development-review.md)。

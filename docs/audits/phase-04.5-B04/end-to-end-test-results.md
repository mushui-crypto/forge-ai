# B04 自动化与端到端结果

## 自动化结果

运行 `npm test`，Node 测试 runner 结果：**92 passed，0 failed，0 skipped**。其中 `scripts/p045-b04-services.test.mjs` 有 13 项 B04 Service 场景，依赖 fake-indexeddb；它们验证 Service 与真实 Repository / Journal / MaterialStorage 实现组合，但不代表 Chrome 原生环境。

| 场景 | 结果与证据 |
|---|---|
| Project/Canvas → Agent → TaskRun → Asset | 通过；刷新/重新打开 fake IDB 后来源、Run、版本及素材关系完整 |
| V1/V2/恢复 V1/V3 | 通过；旧版本不变、恢复追加、current 指向 V3 |
| 规范编辑与版本创建分离 | 通过；普通规范修改不增加 Version |
| Agent → Workflow → Review | 通过；退回与重提后批准，Action 与输出版本幂等 |
| 项目隔离、键冲突和 revision 冲突 | 通过；不同参数不复用旧收据，过期 revision 不覆盖 |
| Journal / 收据故障恢复 | 通过；Project、Task Plan、Workflow Start/Transition、Pin、AssetVersion、Review 各阶段在重开数据库后前向恢复 |
| abort 安全边界 | 通过；receipt-free prepared 操作可幂等中止；有已提交 Review 收据时拒绝 abort 并可恢复 |
| Workflow 暂停、恢复及重新生成 | 通过；TaskRun 状态同步，旧 NodeRun 保留，新尝试追加 |
| Workflow 进入审核节点及同步中断 | 通过；TaskRun 进入 `awaiting_approval`，重开 IndexedDB 后恢复该状态和 Journal |

测试使用隔离的 SoulPact 测试项目与测试数据库，不读取用户的 Ashfall/SoulPact localStorage。Mock Adapter 仅返回标记为 Mock 的字节数据。

## 命令结果

| 命令 | 结果 |
|---|---|
| `npm test` | 92 passed / 0 failed / 0 skipped |
| `npm run typecheck` | 通过 |
| `npm run lint` | 通过 |
| `npm run build` | 通过；主入口 JS 467.28 kB（gzip 144.41 kB），无 500 kB 告警 |
| `npm run test:browser:p045-b04` | 独立 Chrome 7 个 PASS 检查点，详见 [浏览器结果](./browser-test-results.md) |

Fake IDB 的事务、存储和恢复断言不等价于真实 Chrome 证据；真实浏览器具体覆盖以浏览器报告为准。

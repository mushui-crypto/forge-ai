# G02-B 验收矩阵

2026-11-23，在一次性 PostgreSQL 17、真实 HTTP 和实际 Runner 中执行。TokenBox 模式的正式规划用注入 Stub，浏览器用模拟规划和本地持久化的制作版本。真实模型调用为零，生产库未使用。

| 验收 | 结果 | 证据 |
| --- | --- | --- |
| 保留原意图并保存修订目标、步骤和上下文引用 | Passed | HTTP 读回并比较原 payload、新目标与参数、父版本，Chrome 保存版本 3。 |
| 两标签版本冲突 | Passed | HTTP 两个并发客户端基于同一 revision 提交，200/409。 |
| 错误工具、错误参数、循环依赖及目录范围 | Passed | HTTP 拒绝动态写入、无效 revision、指向后续步骤的环和 Workflow 目录模式，错误带步骤位置。 |
| 引用项目、成员权限和删除 | Passed | HTTP 跨项目 422，角色降级后验证 404，已验证之后删除引用再确认 422。 |
| 保存后无法确认及过期确认 | Passed | HTTP 修订写入独立提交，未验证或确认旧 revision 返回 409，删除引用后保留修订并允许重新确认恢复后的资源。Chrome 待验证时禁用确认。 |
| 确认防重及执行后禁止编辑 | Passed | HTTP 同键并发返回同 Run，换键确认旧 revision 被拒绝，只存在一个 Job，已确认 Task 再编辑返回 409。 |
| 已确认 revision 和实际参数 | Passed | HTTP/Runner 比对 Run Detail、确认元数据、三类工具实际输入、调用 revision 及读取结果。执行时注入禁止调用的 Provider，记录零次调用。 |
| 浏览器完整闭环 | Passed | Chrome 13 个检查点覆盖项目入口、创建、读取模拟计划、修订理解和步骤、保存、验证、确认、执行、查看实际调用及刷新后恢复。 |
| 通用自然语言约束及任意产物规格 | Not Tested | 当前范围为只读版本查询，用户编辑的实际约束为工具参数、引用和依赖。 |
| 浏览器双标签竞争 | Not Tested | 双请求竞争在真实 HTTP 集成验证。 |

运行 `npm run typecheck`、`npm run lint`、`npm run build`。构建继续报告大于 500 kB 的现有工作区 chunk 提示。相关自动化共 6 通过、0 失败、0 跳过。

复验时将 `DATABASE_URL_TEST` 指向隔离 PostgreSQL，执行：

```sh
node --experimental-strip-types --test scripts/g02-b-plan-review.test.mjs \
  scripts/p085-d-agent-api.test.mjs scripts/p085-d-runtime.test.mjs \
  scripts/p085-d-next-step.test.mjs scripts/p085-d-server-tool-contract.test.mjs
node --experimental-strip-types scripts/g02-b-plan-review-browser.mjs
```

全仓测试未重跑，本轮审查就绪结论限于上述范围和证据。

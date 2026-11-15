# P09-C02-G02 Binding Revision Upgrade

验收状态：G02 领域服务与 Server API 验收通过（2026-11-12）。此结论不包含 C02-02 UI 交互验收。

## 已验证能力

- Local 与 Server 均支持 Preview 和 Commit。Preview 不写 Canvas；Commit 按整组 Binding 原子升级，Canvas Revision 只增加一次；其他 Definition 的 Binding 保持不变。
- Source Revision 校验、目标 Node 缺失、Preview 后 Canvas 变化均会阻止不兼容 Commit。
- Server 持久化幂等收据在 Canvas 写事务中记录。相同 actor、项目、操作、输入与幂等键重试返回原结果；同一键的不同请求内容返回 409。进程内存状态不作为唯一去重依据。
- 事务中收据写入失败时 Canvas 整体回滚；失败后可重新 Preview，再以相同键成功 Commit。成功后 API 读取可见目标 Revision，Definition 历史 Revision 保留。
- API 权限：Owner/Editor 可 Preview 与 Commit；Admin/Viewer 不可 Commit；跨项目访问被拒绝。响应受 G01 安全投影约束。

Server PostgreSQL 专项逐项覆盖 Preview 无副作用、单 Binding Commit、多 Binding 整组 Commit、其他 Definition 不受影响、提交后读取、单次 Canvas Revision 更新、Preview 后版本冲突、Source Revision 不匹配、目标 Node 缺失、事务失败注入与整体回滚、同键成功重试、同键不同内容冲突、失败后重新 Preview/Commit，以及 Definition 历史 Revision 保留。

## 测试与浏览器证据

- `npm run test:p09-c02-01`：17/17 通过，0 失败；覆盖 Local 与 Server 权限、跨项目、原子升级、事务失败注入、持久化重试及历史 Revision。
- `npm run test:browser:p09-c02-00`：Chrome headless/CDP 页面上下文执行同源受控 API 请求，通过。验证 Owner/Editor Preview 与 Commit、Admin/Viewer Commit 拒绝、成功后重新 GET、Canvas Revision 冲突、跨项目拒绝。没有 G02 升级 UI，因此该结果是浏览器中的 API 验证，不是 UI 交互验收。
- 两轮完整回归均以命令链退出码 0 完成，且各阶段均为 0 失败、0 跳过：全量单元 450/450；PostgreSQL 259/259；C01 5/5；G01 18/18；C02-01 17/17；R1 21/21、R2 24/24、R3 29/29、R4 1/1。Typecheck、Lint、Build、`git diff --check` 均通过。

## 未验证范围与后续项

- C02-02 的画布连线升级入口、交互反馈、键盘与窄屏行为尚未实现或验收；不得将其计入 G02 API/领域服务结论。
- 浏览器测试不覆盖正式升级 UI，因为当前没有该入口；本轮没有为此新增 UI。
- 未调用真实模型，未修改 Workflow Runtime、Approved ADR 或 Graph Contract。

## 本轮相关修改

- `server/src/modules/server-mode/service.ts`：事务内持久化幂等收据与重试语义。
- `server/src/api/business-router.ts`：请求校验及 actor/idempotency 信息传递。
- `scripts/p09-c02-01-write.test.mjs`、`scripts/p09-c02-00-browser.mjs`：Server 专项及 Chrome API 验证。
- 本文、验收矩阵、实施计划和风险记录。

未提交修改均保留；没有自动提交或合并代码。

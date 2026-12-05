# Item25：项目 Agent Trace HTTP 职责

日期：2026-11-29。基线 main `2cf567f3b36fdee0956291c1363463c1c07327f6`（PR100）。本批仅迁移项目执行追踪 HTTP 分支，不改 UI 或持久化。

## 现查与选择

最多审查三个候选：项目 Trace 有完整 HTTP 功能开关、查询/路径分派、错误遮蔽与成功早返回职责，选择此项；Canvas Output 六个解析 helper 已单一实现，移动本身没有重复删除收益，暂缓；game-engine starter 已有 archive 服务，残留 HTTP glue 拆分收益低，否决。Canvas definitions/bindings effect 已有 AbortController 过滤；此前真实 React/Chrome hook 探针仅显示人工同 key 跨项目可保留旧投影，产品按 canvas ID key 且切换清空画布，没有证实真实入口缺陷，不改其 owner。Workflow graph/binding 纯函数依赖与已有 execution-read-model 不作猜测性治理。

真实产品消费者是 `AgentTraceViewer.tsx` 的项目 access 检查、列表及 runs/tasks detail；装配仍为 index → app → router → business-router。全局管理员 `site-agent-trace.ts` 的权限、资源暴露和事务合同不同，保持独立。

## 决定和删除收益

`project-agent-trace.ts` 完整拥有项目 Trace HTTP 分派。中央 router 删除旧分支正文和 trace-read/config 专属 imports，仅保留一次 dispatch；无 fallback/re-export。新 handler 接收请求事实、现有 read client、授权闭包及完成读取闭包；不接收 pool/identity/session/通用 context，不借连接，不自建事务。中央仍唯一拥有身份、CSRF、read transaction、错误转换、失败回滚和 denial audit。收益是 Trace 特有 HTTP 合同可以直接审查及冻结，不以中央文件行数作为目标。

冻结 GET/flag 的 404、仅授权 IdentityError404 遮蔽、授权后 SET LOCAL 3s、子路由 query 先于路径校验的 422、list filter、access、runs/tasks 读取和 Boolean(storage) 原值。成功仍先 finishRead(true) 再早返回，不新增尾部清洗。异常仍落回中央 rollback、pgError、404 audit，错误文案/status/retryable 不变。没有数据、schema、依赖、Local、模型、视觉或前端生命周期变更。

## 行为基线与证据

固定完整旧 router bytes `scripts/fixtures/project-trace-router-2cf567f.ts.txt`，SHA-256 `f9bfc72965ad5e6d777db2ca60cee0d959e06e2639fe69213cc9526a310ec1d5`；loader 校验 hash 并在原目录临时装配，不依赖 git 历史或新实现生成期望值。

`project-agent-trace-handler.test.mjs` 两项测试：旧/新真实 factory 的 1080 对请求比较响应与身份、授权、SQL、commit/rollback/release 序列；包括 GET/POST/HEAD、功能开关、会话缺失、授权遮蔽/其它错误、SET LOCAL/查询/COMMIT 故障、畸形路径/query 和 role 返回值。受控 pool 断言持有 client 时不再次借池；角色权限真值不由这个 mock 证明。另一 ownership guard 核验唯一 dispatch、旧 import/正文删除、无新事务或反向 router import，接入现有 CI contract 步骤。

本地初轮：2 passed / 0 failed / 0 skipped。真实 PostgreSQL 独占数据库中现有项目 Trace HTTP 测试改为 max=1、1000ms 获取超时，成功覆盖既有角色拒绝、跨项目、列表/详情/游标/泄漏约束；全局 Trace 原集成回归也通过，各 1 passed / 0 failed / 0 skipped。增加 SHOW statement_timeout=0 和 waitingCount=0 断言后，两项真实 PG 测试再次通过，0 fail/skip。真实 PG 证据不等于真实 RustFS/Provider、Chrome 全页面或 Linux cgroup 验收。没有新增前端生命周期，不要求以浏览器竞态代替事务合同。

最终复验：新 Trace 两项合同加既有资源合同/guard 合计 7 passed / 0 failed / 0 skipped；包含 Trace 1080 对与资源 797 对旧/新请求比较。typecheck、lint（293 个 MJS 语法检查）、production build 和 git diff --check 均通过。未跑全量 npm test、Linux、付费模型或全端到端 UI。日志在本机 `/tmp/item25-{contract,typecheck,lint,build,real-pg}.log`，独占测试数据库由临时 runner 清理，凭据仅在内存读取且不提交。已有 package-lock.json 修改不属本批。

回滚为整体 revert 此批 handler、dispatch、测试/CI 及文档；无存储或数据迁移。PR、CI 与独立复审留下一阶段，不合并、部署或推 main。

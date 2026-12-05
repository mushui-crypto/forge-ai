# ADR：Agent 五工具纯输入校验

日期：2026-11-29。基线/main `a2ac06ddf15c8b5decdaa422fcf9bf9f55c7e27e`；本批完成 P0-4 和 Local/Server Tool Registry 候选中的纯输入校验子项，不代表整个 Registry 或 P0-4 完成。

## 现状、调用方与公开合同

实施前重新读取 AGENTS、架构 README、任务池及 `/tmp/item20-pr96-merge-delivery.md`，远端 main 与指定基线一致。完整源码/脚本/配置/路径字符串检索和 TypeScript AST 模块引用检查确认只有一份 predicate：原 `src/services/agent/tool-registry.ts` 的 `validateToolInput`。真实直接消费者为该 Local executor、Local `agent-service.ts`（计划解析、next-step、执行前校验）、server `plan.ts` 和 `server-tool-contract.ts`。Server 两条 value import 仅使用 predicate，却评估 Local result/error 模块及其 WeakMap；其余服务/仓储依赖为 type-only。

迁移后只有 Local AgentService 继续运行时导入 Local executor；边界测试为断言旧模块仅导出 `createToolRegistry` 而导入它，不实例化服务。AST 扫描 `src`、`server/src`、`scripts` 的静态 import/export、import type、require、动态 import 与 URL 后，没有其他 Local executor 运行时消费者。有限求值之外的五个引用已人工复核：`d03-a-migration.test.mjs` 拼接迁移 SQL 路径；`pp-v12-canvas-edit-browser.mjs` 的三处引用加载显式配置的历史 server entry/persistence/compat server；`lib/d03-historical-fixture.mjs` 从历史 worktree 加载指定 fixture。它们不是当前五工具 predicate 消费者，未因本批扩大边界而改写历史 fixture。

根 package 为 private、无 exports/publish 合同；server 没有独立发布包。浏览器审计 JSON、旧架构及 ADR 中的路径为历史证据，保持原样。GitHub 可见代码搜索该路径返回 11 个其他仓库的文档命中，未证实对 FORGE 模块的运行时消费；搜索并不能证明不可见仓库绝无消费者，不据此新增永久兼容 facade。

共享模块导出 `AgentToolName` 五值 union 与 `validateToolInput(name, value): value is Record<string, unknown>`。仓储原 `PlannedTool` 公开路径保留为该 union 的 type alias，只改一个定义，既保持全部历史类型消费者，又移除 shared → Local repository 反向依赖；不搬迁 plan/run/invocation 等领域类型。类型合同验证两个名称精确相等、五值集合、narrowing，以及未知工具名在 TS 调用处仍报错。

## 方案比较与 Deletion Test

| 方案 | 删除测试 | 决定 |
| --- | --- | --- |
| 提取最小纯 predicate 和三个私有 helper，迁移全部四个模块 | 可删旧 predicate 定义/导出及两条 server → Local value import；实现仍只有一份，Local execute 保留，无 re-export | 采用 |
| 新建共享 Registry/schema 框架并统一校验、执行投影 | 不能删两个不同 executor、授权、错误包装或 plan/schema；新增适配器且必须裁决既有差异 | 拒绝，复杂度和语义风险均增加 |

`src/shared/agent-tool-input.ts` 无 import，只做冻结的输入判断。Local `exact`/`finite` 因分支独立检查仍在本地使用，保留有责任依据的小 helper，未抽取通用校验框架。Local execute 的归一化、保存、result/error，Server 扩展工具/授权/错误包装，以及两套 plan 验证和 schema 版本均不变；没有用看似重复的分支检查作为无依据删除对象。

## 冻结语义与独立合同

生产 predicate/helpers 原样提取，只将参数类型名字替换为结构等价的共享 union。`scripts/fixtures/p08-tool-input-baseline.ts` 从精确基线捕获原实现，只有 name 参数类型扩大为 unknown 便于探测 TS union 外行为；测试以固定 SHA-256 防止跟随生产代码重生成。生产实现不导入 fixture。

独立真值表对新旧实现分别断言结果，再以字段扰动矩阵做差分。覆盖 null/array/非对象、额外/缺失/undefined/继承/不可枚举/symbol keys、null prototype、Date、空白、长度 100/101、200/201、3000/3001 与 UTF-16 长度；覆盖 finite/NaN/±Infinity、坐标负值/负零、尺寸负零/零/最小正数、nullable/空/长 engine、constraint 每项长度、显式 undefined、稀疏及大数组。

须保留的非直觉行为：三个读取工具仅要求没有 own enumerable string keys；写入必须有 6 或 5 个 own enumerable keys，继承 required 字段不能补足计数，继承额外字段不导致失败；symbol 与不可枚举额外字段忽略。constraints 的 every 跳过稀疏孔洞，没有 runtime 数量上限；Server schema 仍宣称 maxItems 40。documentId 和 engine 字符串仍无长度上限。union 外未知 name 在原 predicate 中落入 asset_specification 的最后分支，可以对有效规格返回 true；Server Registry 的未知名拒绝保持独立。此批不顺便修正上述任何行为。

## 导入与纯边界防回归

复用前一批 export guard 的 TypeScript AST/词法绑定机制，抽出到 `scripts/lib/import-boundary.mjs`，原 export 守卫和其全部回归继续使用同一实现。只参数化 forbidden 路径与必要自由全局名单，没有新建通用分析器、依赖或全仓规则。Agent gate 检查整个 server 源码对精确 `src/services/agent/tool-registry.ts` 文件的引用，不禁既有其他 Local 服务；同时检查四个真实调用方直接导入 shared，旧模块无 predicate re-export。

路径合同继承静态 import/export、type/import-equals、alias、规范化相对路径、`.js` → `.ts` 解析、括号、const 原始字符串、字符串相加/模板和直接 file URL；精确文件补充 query/fragment 去除，URL 用标准解码。表达式求值最多 20 层并拒绝循环；不能确定的模块引用或 file-relative URL 失败关闭；const URL 对象仍视为可变，不能沿变量推断 import 目标。没有例外表，不把这条 server 规则推广到历史脚本的环境配置加载器。

shared 不允许任何模块依赖（包括 type-only）或自由平台 API。仅允许 `Record` 类型、`Object.keys`、`Array.isArray`、`Number.isFinite` 和直接 `Number(value)`；Object/Array/Number 裸 namespace 别名不放行。词法局部变量/参数、普通属性和被遮蔽的 require/URL 有正例，free fetch/process/globalThis、require/dynamic import、有副作用的构造器有反例。此为有限明确策略的防回归守卫，不声称抵抗任意反射、原型篡改或混淆代码的沙箱保证。

## 验证、进度与回滚

本地 Node 24.18.0：相关 shared 合同/导入守卫（含原 export 回归）、export 字节、P08 runtime、Agent mock/E1、P08.5 server-tool-contract/next-step、agent-canvas-contract 共 39/39 通过，零 skip；进一步的边界增量按最终日志报告。真实隔离 PostgreSQL 17 数据库、HTTP API、Worker 与 RustFS fixture：`p085-d-agent-api`、`p085-d-runtime`、`p085-d-server-tools` 共 3/3 通过，零 skip，覆盖计划/执行/取消/恢复/作用域/Server 扩展与真实 S3 material。初次 fixture preflight 使用默认 postgres role 失败，改用容器配置的实际角色后创建独立数据库成功；未连接生产库或改共享数据库配置。

typecheck、lint（283 个 MJS 语法检查）、production build 通过。新增 CI 执行冻结输入/纯边界/P08/Server schema/next-step，以及使用已有 PostgreSQL service 的 Agent API/恢复集成；已有 Agent/Director/browser/RustFS gates 保留。最终提交 head、CI run/check 结论和独立复审交接在交付报告记录，本文不提前宣称 CI 通过。未运行全量 npm test、PP V1.1 Linux decoder 门禁或真实模型供应商调用；模拟 provider 并非真实模型验收。

不修改用户数据、schema、IndexedDB/localStorage、历史读取或 idempotency/recovery 语义。回滚为整体 revert 本批独立 commit：恢复原 predicate 和四模块 import、原 type union 与 CI/test/doc 变更；不需要数据迁移、不重新执行业务操作。最终 head 冻结后交独立复审；未经后续授权不合并或部署。

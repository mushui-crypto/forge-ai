# ADR-023：服务 Worker 错误输出的唯一序列化 owner

2026-12-01，Item55 / P1-5 窄批次，本地候选，待独立复审。源码基线为实际 fetch 的 `main fc7bc02be9141159220e432dff9d6952d4d8902f`。PR120–123 是独立分支，本批没有把它们当已合并代码，也不删除其实现。全仓日志治理、关联链与部署验收仍开放。

## 真实调用链与所有权

`createForgeServer` 是六条错误回调的唯一装配入口。它保留具体事件及调度职责，通过 `worker/error-log.ts → JSON.stringify → console.error → stderr` 输出。新模块只拥有既有两字段序列化，不拥有错误判定、任务状态、重试或生命周期。

|真实消费者|触发路径|原事件|错误输入基线|
|---|---|---|---|
|Production Batch|`startWorkerLoop(batchCoordinator).onError`|`production.batch.worker.error`|隔离 pool 抛错，TypeError|
|Agent|`runner.runOnce().catch`|`agent.worker.error`|同一隔离 pool，PersistenceError|
|Workflow|`startWorkerLoop(workflowRunner).onError`|`workflow.worker.error`|同一隔离 pool，PersistenceError|
|Material Derivative|`startWorkerLoop(derivativeRunner).onError`|`storage.derivative-worker.error`|独立子进程替换 runner.runOnce 抛 SyntaxError|
|项目删除|`processProjectDeletion` 经 `startWorkerLoop.onError`|`project.deletion.worker-error`|隔离 pool，TypeError|
|服务 Worker 关闭|`workerShutdown.catch`|`server.shutdown.worker-error`|独立子进程替换 Agent.waitForIdle 抛 RangeError|

全部六处旧 `console.error(JSON.stringify({event,errorType:…}))` 执行体已删除，没有兼容转发或第二套 serializer。依赖方向仅 `index → worker/error-log`，后者不导入领域、数据库、Provider 或轮询器。各运行器继续负责自己的失败事实。

范围外：HTTP 错误有 requestId，启动错误有固定 message，另一个 `server.shutdown.error` 接收已知 Error；数据库 pool 输出 code/stage/retryable，领域 interruption 带各自 ID/诊断。这些是不同合同，不能为减少表面重复而并入本函数。

## 两方案与 Deletion Test

A（采用）：保留六个明确的消费者回调，删除六份相同序列化，把 `Error.name / UnknownError` 与 stderr 字节顺序交给一个有界 owner。维护者和 Agent 可定位唯一实现，六类消费者共享隐私回归约束；用户侧错误响应和任务调度保持既有行为。

B（否决）：全局 logger 或统一 pump。前者要求决定 requestId、message、诊断字段等不同合同；后者改变调度与重试。没有同语义完整删除目标，不能作为本批实施。

Deletion Test 通过：删除六份旧执行体仍能从真实服务路径得到原事件与错误分类；只保留一个正文。将 Agent 接线改成 Workflow 事件，服务测试失败；恢复一个旧内联正文，静态删除守卫失败；把 raw error 加进 serializer，固定字节用例失败。三次变异均 exit 1，随后源文件按原字节恢复。该结论仅适用于六条两字段合同，不证明全仓不存在其他重复。

调度更正：Agent 首轮是 `setTimeout(pump,500)`，并非立即执行；失败后继续固定 500ms。shared poll-loop 的初次 interval 和连续错误退避保持原实现。本批没有修改任何计时、stop、waitForIdle、Promise rejection 或领域错误类型。

## 独立行为基线与机器约束

长期入口为现有 `npm test` 的 `scripts/*.test.mjs` 自动发现，以及可定向运行的：

```sh
DATABASE_URL_TEST=<隔离本机测试集群URL> node --experimental-strip-types --test scripts/worker-error-contract.test.mjs
```

测试不读取 `.env.postgres` 或宿主 DATABASE_URL。derivative 用例只接受显式本机 `DATABASE_URL_TEST`，沿用已有集成 fixture 的 create/migrate/drop 临时库生命周期，生成独占 UUID 库并核对 current_database；再把该库 URL 传给白名单子进程。存储仅用 `127.0.0.1:1`、测试 bucket 和假凭据，不继承宿主存储身份。没有显式测试 URL 时，这一用例明确 skip，其他四项仍可执行；不制造全局 zero-skip 政策。

五项约束：

- 六事件 × 十二输入，共 72 行预期 stderr 字节；固定输入/期望值不由新实现推导。覆盖 TypeError、自定义 name、引号/换行/Unicode、空和 undefined name、null/undefined/字符串/数值/BigInt/Symbol、带恶意 getter/toJSON 的非 Error。stdout 必须为空。
- 静态 AST 只阻止六个旧事件对象正文重新进入 index；不固定回调参数名、import 写法或回调语法。
- 三个独立服务子进程覆盖六条真实接线；四条使用抛错 pool，derivative 使用真实临时 PG 库和替代 runner，shutdown 验证原 rejection identity 仍向 waitForWorkerShutdown 传播。stdout 为空，stderr 字段和字节精确匹配。

独立旧基线来自 fc7bc02 六条回调及服务实测，旧回调只保存在私有调查证据，不进入长期仓库测试。旧/新六事件 × 三输入的 18 行逐字相等；独立复审亦核对原六回调与基线一致。消息、stack、cause 和非 Error 原始 payload 仍被省略；Error.name 按历史合同原样保留，不能声称 name 已脱敏或全局日志绝不含敏感信息。

## 本地验收与限制

Node 24.18.0 / macOS、PostgreSQL 16.14 专用本机集群，先单独复现 derivative 子进程，再运行上述五项：5 pass / 0 fail / 0 skip。三次负向变异均被捕获。typecheck、lint（317 个脚本语法检查及 ESLint）、生产 build 通过；Item29 分类测试 1 pass / 0 skip，直接依赖边界 check diagnostics=0（仍有已分类未解析引用，不证明完整传递图）。临时库已删除，独占集群停机。私有日志在 `/tmp/forge-worker-error-evidence`，不是仓库运行前置文件。

不新增 GitHub Actions 步骤，使用本地入口。不把历史 CI 或其他 PR 的结果提升为本 head 通过。未跑全量 npm test、浏览器、模型、RustFS 媒体、LinuxKit 或生产验收；本批没有 UI、SQL、业务写入或 Provider 变更。没有真实付费请求、部署或合并。Item43 风险与暂停实验、Local 保留及 Item36 裁决继续有效。

P1-5 仅六条固定日志合同完成迁移；Worker/迁移/storage 全关联链仍未全查，usage SSOT 和运维策略仍属各自决策。后续候选需独立调用图和删除证据，不能把未调查范围标为无价值。

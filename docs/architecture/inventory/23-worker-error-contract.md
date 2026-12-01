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

普通用例由 npm test 自动发现，也可以定向运行。清除数据库环境后，8 项通过，零跳过。

```sh
env -u DATABASE_URL -u DATABASE_URL_TEST node --experimental-strip-types --test scripts/worker-error-contract.test.mjs
```

四个子进程分别只允许一个真实 Worker 方法访问抛错 pool，其余三个方法返回空结果。每个子进程核对唯一一行 stderr 的事件名、错误类型和换行。交换 Agent/Workflow 事件名造成两个 PersistenceError 用例失败，交换 Batch/Deletion 事件名造成两个 TypeError 用例失败。恢复两次变异后，生产文件与原提交逐字一致。其余用例覆盖 shutdown rejection identity、derivative 服务接线、72 行固定字节及旧内联实现删除守卫。历史旧/新 18 行字节相等；Error.name 沿用原值。

真实 PG 验收独立运行，1 项通过，零跳过。配置仓内测试 fixture 所需的 DATABASE_URL_TEST 或 .env.postgres 后执行：

```sh
node --experimental-strip-types --test scripts/worker-error-contract.integration.mjs
```

现有 executionFixture 校验本机 54330/forge_ai_test，创建、迁移、清理独占随机库；测试把随机库 URL 传入与普通测试共用的 derivative 场景。白名单子进程仅使用回环存储端点和假凭据。普通场景使用回环拒绝端口。共享 PG 容器继续运行。

原生产实现提交已通过 typecheck、lint、build 与 Item29 依赖检查。本次复审修订仅涉及测试与记录。验证日志保存在 /tmp/forge-worker-error-evidence。

不新增 GitHub Actions 步骤，使用本地入口。不把历史 CI 或其他 PR 的结果提升为本 head 通过。未跑全量 npm test、浏览器、模型、RustFS 媒体、LinuxKit 或生产验收；本批没有 UI、SQL、业务写入或 Provider 变更。没有真实付费请求、部署或合并。Item43 风险与暂停实验、Local 保留及 Item36 裁决继续有效。

P1-5 仅六条固定日志合同完成迁移；Worker/迁移/storage 全关联链仍未全查，usage SSOT 和运维策略仍属各自决策。后续候选需独立调用图和删除证据，不能把未调查范围标为无价值。

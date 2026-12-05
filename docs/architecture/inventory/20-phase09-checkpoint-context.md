# ADR Item53：Phase-09 checkpoint 绑定 Node 执行上下文

状态：本地实施，等待独立复审；基线 main `fc7bc02be9141159220e432dff9d6952d4d8902f`（2026-11-30 fetch）。独立于 PR120，不包含其 value-identity 代码；不合并、部署或执行付费模型。Item43 保持开放及暂停重复实验，Local 退休否决不变。

## 真实错误路径与行为基线

`p09-c02-03-regression.mjs`、`p09-d1-regression.mjs` 两个恢复入口调用 `runPhase09Regression`；`p09-c02-02-regression.mjs` 使用同一 owner 但无 checkpoint。此前恢复只验证 codeHash，再按 name 与 exitCode=0 复用。原始 owner 全字节冻结在 `scripts/fixtures/phase09-regression/pre-execution-identity.txt`，SHA256 `015d85503bed23aaddb7231bf303c6d36048592cc2f89e5663d40fd44cdba5ac`，与精确 main 相同，不参与产品运行。

真实 D1 CLI、真实 D1 测试文件与本地 PG16 SELECT 1 实证：设置 `NODE_OPTIONS=--test-name-pattern=__checkpoint_probe_no_match__`，没有 D1 测试回调运行，Node24 仍退出0，并把文件统计为1 pass/0 skip。随后同源码改为 `--test-name-pattern=canonical` 并 `--resume`，旧版直接跳过 D1；直接执行相同 canonical 选择确实运行字节摘要断言。只凭 exit0、pass 或 skip 数量无法区分覆盖面。

PATH 的隔离 npm 边界在 D1 之后、unit 之前明确 exit23，runner 总进程退出1，避免启动无关验收，不记为两轮成功。候选用同 CLI/数据库/测试/边界对照：恢复在子步骤和报告修改前拒绝不同上下文。原始日志、报告和边界脚本保留于 `/tmp/forge-checkpoint-evidence`，无生产连接。

## 两方案与 Deletion Test

|方案|收益与代价|删除判断|裁决|
|---|---|---|---|
|A：现有 checkpoint 增加 Node 执行摘要，恢复同时校验源码与执行摘要|保留同环境恢复；现有 owner 一次覆盖两个真实消费者，无新依赖/配置层|删除摘要检查会恢复已实证误复用|采用|
|B：恢复一律重跑，或按日志 pass/skip 决定复用|前者丢失恢复收益，后者被真实无匹配文件 pass1/skip0 绕过且引入未授权必验政策|日志策略不能辨认测试选择，无安全替代收益|否决|

替代 report 层仅凭 codeHash 即信任历史成功的条件；每步 name/exitCode 判断保留在上下文验证之后。没有重复清单、备用 runner 或新目录转发。不重做 Item36 preflight、Item30 收敛或新增 summary 工具。

## 所有调用方与实现边界

唯一 owner `scripts/lib/phase09-regression.mjs` 计算 versioned SHA256：Node 版本、平台、架构、实际 executable、execArgv、`NODE_OPTIONS`、小写及大写 `npm_config_node_options`（npm 子进程启动选项）。只存 executionHash，不存可能携带凭据的选项/预加载路径原值。缺失或不同摘要要求从头运行两轮，不补签旧报告。

两个 checkpoint CLI 自动使用新验证；C02-02 不写摘要，仍不复用。源码 hash、PG preflight、选择、命令、计数、环境继承、suite skip/失败语义、timeout、报告路径保持现有合同。没有 UI、SQL、存储数据或业务状态迁移。开发者保留合法恢复，Agent 可识别当前证据；用户既有功能不变。

## 独立回归与机器约束

`phase09-execution-context.test.mjs` 对冻结旧 owner 与候选运行同一操作：真实 CLI、Git 指纹、Node 测试子进程及外部 assertions.log 作真值；PG Client 仅在单位夹具替身中模拟连接，其余验收在明确边界停止。上述手动探针另用真实 PG/产品 D1 文件。

覆盖两个阶段的旧版误复用/候选拒绝且报告不变；同选项复用；缺摘要拒绝；execArgv/npm 两拼写变更与原值不泄漏；C02-02 原行为；三个真实 CLI 必须委托 guarded owner，不得恢复局部 spawn/checkpoint。冻结 fixture 哈希受约束，CI 显式执行本测试。

定向新增回归 8/8、既有 C02-03/D1 两轮及选择解析 3/3，均零 skip；typecheck、lint（317 MJS）、生产构建通过。删除 executionFingerprint owner 及仅移除摘要校验两项受控负例均 exit1，恢复后新增 8/8 通过。CI/冻结 head 随交付提供，不把未启动记绿。

首次新测试夹具因继承 NODE_TEST_CONTEXT 压制嵌套 Node 测试，及 D1 之后意外再执行单位夹具，出现真实失败；修正夹具隔离/边界后通过，未改变产品断言。误启动包含既有 PG/源码变化项目的整个旧测试文件，在仅完成 C02-02 部分合同后中断，不作完整通过证据，未继续或重试这些专用项目；随后仅选择 C02-03/D1 两轮与清单三项。失败/中断日志均保留。

## 任务池、限制与回滚

P0-3 仅此实证子项增量收口。executionHash 不是完整环境指纹：不证明 DB 数据/版本、RustFS 内容、Chrome/cgroup、可变 preload 文件、npm 可执行文件或外部 fixture 相同；相同选项不证明测试完整。不新增全局 zero-skip 政策，不禁止有意过滤的新运行，也不把它升级为完整验收。

Conversation 生命周期和 Agent 读投影仍待查，不据此删 legacy reply/preview/checkpoint；不强合 Workflow、Review、Production 或 lineage。全套 phase09、浏览器、Linux、生产及付费 provider 未验。不修计费或 rerun。

回滚仅此工具提交并保留日志报告；旧版忽略新增摘要，回滚后跨上下文恢复不能计作有效当前验收。无用户数据/SQL/localStorage 迁移。

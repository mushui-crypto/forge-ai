# Item19：phase-09 回归执行收敛

2026-11-30 增量：[Item53 checkpoint Node 上下文](20-phase09-checkpoint-context.md)在真实 D1 发现不同测试选项复用旧成功，现恢复增加执行摘要验证；下文 codeHash-only 合同是此前历史，不代表该修复后的全部复用条件。PG preflight 与 suite skip 语义保留，完整环境指纹仍未完成。

日期：2026-11-29。状态：实现及本地行为验证，待最终 head 的 CI 与独立定向复审。对应 Orca 调度 Item19，以及已合入任务池 P0-3 的重复执行治理子项；没有完成 CI 测试矩阵、fixture preflight 或必需级别决策。基线为 `6122348`，本批在 PR #95 的初批语法门禁 `22a201a` 后继续，保留其独立提交；CLI symlink 复审修复也单独提交。

## 原事实与入口合同

初批只比较完整 CI/package argv，得出没有相同完整调用；这个结果不等于没有重复实现。三个 phase-09 runner 确有重复的顺序选择、子进程循环和两份 checkpoint 逻辑。初批未合并它们是范围选择，不能用语义差异否认共享部分；收到后续授权后，本批收敛共同逻辑并保留下表差异。

| 入口 / 实际仓库调用方 | 选择与首步 | checkpoint / 计数 | 报告与失败 |
| --- | --- | --- | --- |
| `scripts/p09-c02-02-regression.mjs`；package `test:regression:p09-c02-02` | unit → postgres → C01 → G01 → C02-01-G02 → C02-02 → R1–R4 → typecheck → lint → build → diff-check | 两轮；忽略 `--resume`，始终新报告；无 codeHash；取日志第一组汇总 | `c02-02-evidence/regression-results.json`；日志临时目录前缀 `forge-c02-02-regression-`；entry 不含 logPath；失败输出最后 5000 字符并退出 1 |
| `scripts/p09-c02-03-regression.mjs`；package `test:regression:p09-c02-03` 及 C02-03 实施文档 | 同上，在 C02-02 后加入 C02-03 | 两轮；同 codeHash 才续跑；只跳过已有 exitCode=0 的同名步骤；取第一组汇总 | `c02-03-evidence/regression-results.json`；前缀 `forge-c0203-regression-`；entry 含 logPath；失败尾部 6500 字符并退出 1 |
| `scripts/p09-d1-regression.mjs`；D1 实施文档中的直接 Node CLI | C02-03 选择前再加 D1：当前 `process.execPath --experimental-strip-types --test scripts/p09-d1-output.test.mjs` | checkpoint 同 C02-03；特意取最后一组汇总，不能改为第一组 | `d1-evidence/regression-results.json`；前缀 `forge-d1-regression-`；entry 含 logPath；失败尾部 6500 字符并退出 1 |

三个路径都有已知外部 CLI 用途，所以保留原入口。仓库 `rg` 结果未发现其他运行时导入这三个文件；原 package 命令和历史文档无需改名。原 CI 不调用它们，本批不声称统一或去重了原 CI 的选择。

所有子命令的 argv、顺序、name-pattern（这三个选择无新增过滤）、进程环境与服务准备责任保持原样：npm aliases 仍是原 package 定义，D1 直接用当前 Node，diff 使用 Git。子进程继承 `process.env`，不增加服务启动、自动 skip、失败重试或环境回退。任一非零或信号退出即写日志/报告、停止当前轮和后续轮、顶层退出 1；spawn 错误仍拒绝运行。成功执行完两轮才写 completedAt。

codeHash 仍由 `git ls-files --cached --others --exclude-standard -z` 的既有路径过滤、排序和逐个路径+文件字节 SHA-256 得出；未改过滤、哈希算法或历史数据。迁移本身修改源码，因此旧 checkpoint 的 codeHash 会拒绝续跑，这是原版本的同代码约束；不要改历史 checkpoint 来强行恢复。

## ADR 与 Deletion Test

| 方案 | 删除能力 | 删除新增层后 | 决策 |
| --- | --- | --- | --- |
| A：一个 JS 共享执行内核，导出阶段选择函数；原 CLI 仅选阶段 | 删除三份内联清单、三份循环、两份指纹/checkpoint 实现、三份汇总解析；保留明确的无 checkpoint / 第一或最后汇总策略 | 三个已存在入口还需要恢复重复实现才能保持合同；共享层封装了真实重复 | 采用；无需通用配置解析器或新依赖 |
| B：JSON command catalog + suite 引用 + profile manifest + 通用 runner | 同样能删除重复，但须新增载入、引用展开、未知引用/顺序/路径验证，并仍需实现不同 checkpoint 和计数策略 | 删除 manifest 解析层、直接使用一个小型 JS 选择函数仍可表达全部组合 | 不采用；当前三个固定阶段不足以抵消额外配置与解析复杂度 |

`scripts/lib/phase09-regression.mjs` 是唯一生产选择及执行实现。三个历史 CLI 继续原路径，各只传入阶段；这是保留已用入口，不是为新目录增加无调用方的转发层。有意差异用 stage 的窄判断表达，不把不同 checkpoint 格式硬转为统一格式，不迁移旧报告。

## 自动证据与删除清单

旧实现按基线原字节冻结在 `scripts/fixtures/phase09-regression/*.legacy.txt`，仅供测试复制为临时 CLI；不是仍可调用的旧生产 runner。三份 fixture 已与 `git show 6122348:scripts/p09-<stage>-regression.mjs` 逐字核对。生产文件的旧内联 `steps`、spawn 循环、fingerprint、resume、报告写入和 count 实现全部删除，由一个共享模块替代。

`scripts/phase09-regression.test.mjs` 使用隔离临时目录和可控 npm/git 子进程，对冻结旧实现与新 CLI 做黑盒对照，不连接数据库或服务，不改真实 evidence：

- 三个入口完整两轮的实际 argv、顺序、继承环境标记、报告字段/计数和有意差异相等；动态时间和临时日志绝对路径不要求字节相等，但保留字段及日志位置策略。
- 非零 23 和信号退出都在相同步骤阻断、最终退出 1；故障子进程先启动继承输出管道的长驻孙进程，旧/新 CLI 均必须在 8 秒有限超时内退出，测试结束按记录 PID 清理所有注入的孙进程；长日志的 5000/6500 字符截断与旧版相等，不执行后续 build 或第二轮。
- 失败后的 resume 只跳过成功步骤，完成后 resume 不执行已成功步骤；改源码后两个 checkpoint 入口拒绝运行，C02-02 仍忽略 resume 并执行两轮。
- 选择内步骤名无重复，npm alias 和直接测试路径均存在，未知阶段失败；旧/新选择精确对照捕获遗漏或次序变化。
- 两个删掉三条局部 syntax 选择的 D1 验收 runner 在临时副本中保留原收集流程，注入一个新增的空格路径无效 MJS；二者仍必经真实语法 lint，lint exitCode=1、日志含 SyntaxError、最终验收 CLI 退出 1；A gate 两轮均记录 lint 失败。不是只检查源字符串含 lint。

CI 新增的合同步骤运行语法 CLI 6 项和阶段回归 11 项，原 CI 的测试文件、顺序、过滤、环境和服务完全保留。新测试不依赖仓库 Git metadata：Git 命令仅在隔离 fixture 中模拟既有合同，可在 source archive 中运行。真实全量阶段验收仍需要原 PostgreSQL/HTTP/S3 fixture；本批没有伪称 mock 子进程证明了这些业务用例通过，也没有跳过失败用例。

本地运行：上述 17 项均通过、0 skip，`npm run lint`、typecheck、build 与 diff-check 按最终改动重跑；最终 head、GitHub CI 和定向复审结果随调度交付。后续待决策的层级/preflight/必需门禁、Local reader 保留及业务运行边界不在本批改变。

### 失败生命周期补正

独立复审与冻结旧实现探针确认：`b04faeb` 将原 `process.exit(1)` 改为返回状态后设置 exitCode，会等待孙进程持有的输出管道。修复前，三个入口的新增持管道探针均到 8 秒超时而非退出 1，旧实现均退出 1；共享内核恢复写完日志和报告后立即 `process.exit(1)`，不改变成功退出或续跑路径。该修复独立提交，替代此前冻结点；探针同时覆盖非零退出与信号退出，避免仅验证失败报告而漏掉 CLI 生命周期。


## Item30：PG preflight 子批（本地可审，尚未提交）

每次 runPhase09Regression 在建立/读取 checkpoint 与计算源码指纹前执行 PG preflight，含完成后的 resume；选择顺序、两轮、子测试断言与 timeout 不变。缺连接返回 `PG_ENV_MISSING`，连接/SELECT 1/关闭失败返回 `PG_UNREACHABLE`，CLI 退出 1，无数据库地址或原始异常输出；未成功前不写 evidence 或启动子步骤。Client 在 connect/query 的 finally 中关闭。

合同核对纠正最初规格：p085-b-postgres.test.mjs:9、p085-e-storage.test.mjs:7 等现有测试明确读取仓库根 `.env.postgres`，不能强制只允许 shell env。实现按显式 DATABASE_URL_TEST 优先，未提供时仅从该文件 parseEnv 提取同名字段，不读取通用 `.env`、不加载文件中的其他变量；选定地址仅用于 probe 并传给子命令，不写报告。显式空值拒绝而不回退。

选用现有 pg Client 的只读 SELECT 1，不新增服务管理或依赖；5 秒连接/查询边界仅用于新增探针，不修改现有测试 timeout。无独立 manifest，也不修改 phase09Steps。注入 client 的单元测试验证缺配置、显式优先与文件来源、失败脱敏及关闭；现有三阶段黑盒 fixture 用临时 pg 替身保留旧/新顺序合同，并验证完整 checkpoint 或旧指纹 checkpoint 均不能绕过 PG 验证。替身只存在临时测试目录，不参与生产环境配置。

CI 原合同步骤显式加入 phase09-preflight.test.mjs；额外在现有 PG service 上运行 phase09-preflight.integration.mjs（从不 skip），验证真实成功与不可达失败。普通 npm test 不匹配该 integration.mjs，避免无环境时把真实集成混入纯探针合同测试。本地另建独立临时 PG 容器，成功 SELECT 1 与不可达均已验证并销毁容器；此证据仅属于 preflight，不代表完整 phase09、RustFS、媒体、browser 或 provider 验收。

仍未完成 P0-3：探针不证明 CREATE DATABASE 权限、RustFS/Chrome/cgroup、fixture 专属变量或每个子测试未 skip；源码 hash 未新增环境指纹，旧 checkpoint 的业务步骤复用策略仍保留。149/39 为 Item30 基线静态文本计数，新增测试后应重算，不能当最新覆盖数，更不能当 CI 实际执行结果。远端 main 76fc7b3 已由协调者 API 独立确认；本地 main 落后，不据此改写分支。

验证环境 Node v24.18.0；CI 声明 Node 22（尚未远程执行）。本地 lint、typecheck、build 成功；最终语法扫描 298 文件 0 失败；真实 PG integration 1 pass/0 skip，临时容器已清理。原 lockfile 工作区差异保留，未安装依赖或修改锁文件。

最终定向结果：新增 preflight unit 4 pass/0 skip；三阶段 PG validation checkpoint/旧指纹阻断 3 pass/0 skip（/tmp/item30-resume-tests.log）；原 runner 11 项在 /tmp/item30-tests.log 均通过。该首次组合运行末尾三项因新增旧 checkpoint fixture 缺 logDirectory 导致测试清理失败，补成完整旧报告后仅重跑受影响三项并全部通过，未修改产品断言/超时；不要把首次组合日志标为全绿。语法/cleanup 另组14 pass/0 skip（含当时3项preflight unit），真实 PG integration 1 pass/0 skip。等待远程 CI 与独立复审，无提交。

最终完整组合重跑：node --test scripts/phase09-regression.test.mjs scripts/phase09-preflight.test.mjs scripts/phase09-preflight.integration.mjs scripts/check-script-syntax.test.mjs scripts/d1-cleanup-exit.test.mjs；使用独立临时PG容器并于finally移除，结果见 /tmp/item30-final-combined.log。原始组合失败日志保留 /tmp/item30-first-combined-failure.log；新增配置来源与全部子进程地址一致性测试不读取真实env，所有文件并发执行下通过。
最终汇总：31 tests，31 pass，0 fail，0 cancelled，0 skipped。

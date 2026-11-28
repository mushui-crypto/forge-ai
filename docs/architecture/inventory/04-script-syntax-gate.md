# 脚本语法门禁闭环

日期：2026-11-29。核对基线：`6122348e225d5569568e4c38603bbc1326936729`（PR #94 合入后）；工作区开始时干净，命令级禁用失效的本地 Git HTTP proxy 后 fetch，HEAD 与 `origin/main` 一致。遵循根 AGENTS 和架构 README；本批不涉及页面、运行时、数据或部署。

## CI 选择清单审计与 Deletion Test

实际调用的权威来源是 `.github/workflows/ci.yml`、`package.json` 和 `scripts/`，而不是盘点快照的统计。基线 CI 有 6 条直接 Node `--test` 命令，package 有 13 条显式 Node `--test` 命令；逐个用 `shlex.split` 比较完整 argv，没有完全相同的 CI/package 调用。`npm test` 的 glob、`test:postgres` 与阶段测试有覆盖交集，但覆盖交集不是冗余门禁：运行环境、调用目的和组合不同。CI 的 name-pattern、PostgreSQL/RustFS/Chrome fixture、必需/可选和执行顺序均不能由路径交集推断。

三个 phase-09 regression runner 也有共享步骤子序列，但整个选择不同：C02-02 不含 C02-03，D1 额外执行 D1，checkpoint、汇总解析和证据路径也有差异。这仍是真实重复实现；初批没有把它与语法门禁合并。后续授权后已在同 PR 独立批次完成[共享执行内核](./05-phase09-regression-kernel.md)，保留这些差异；没有增加 CI 转发层。

| 方案 | 可删除什么 | 删除新层后的结果 | 决定 |
| --- | --- | --- | --- |
| A：把所有 CI/package 命令搬到 JSON，再加通用 runner | 没有完全重复的完整调用可删；只移动唯一的选择 | 删除 JSON/runner 后，现有直接命令已能表达相同真实复杂性 | 不实施；增加名称、引用解析和维护面，不能用清单包装交集 |
| B：按已合入任务池的 P0 MJS 语法检查项，复用现有 lint 门禁，自动发现脚本 | 删除两个验收 runner 中三条手选文件语法检查 | 删除发现器会恢复 274 个既有 MJS 文件未被 CI 系统性解析的缺口；删除三个旧选择不会丢覆盖 | 实施；不需产品/部署决策，不新增依赖或配置清单 |

本批选择 B：没有创建测试选择 manifest，也没有修改现有测试集、顺序、name-pattern、服务或 skip 规则。完整 fixture 分层、PR 必需级别和 preflight 策略仍是 P0-3 的待决策部分，不声称在本批完成。

## 实现与删除

`npm run lint` 在原 ESLint 命令之前运行 `scripts/check-script-syntax.mjs`，递归发现 `scripts/**/*.mjs`，逐个调用当前 Node 的 `--check`；不会 import/执行脚本，不启动服务或浏览器，不读取业务数据。文件按路径稳定排序，错误逐条输出，任一语法/启动错误返回非零，缺目录、空集合和 MJS 符号链接拒绝通过。这里增加的是语法层，不声称 ESLint 已覆盖 MJS 的未定义变量或语义规则。

删除 `p09-d1-nonmedia-verification.mjs` 的单条 `syntax` 路径选择，删除 `p09-d1-a-gate-verification.mjs` 的 `syntax-test` 和 `syntax-runner` 两条选择；两个 runner 已有的 `lint` 步骤现在覆盖原三个文件及其他脚本。旧 evidence、日志、reader 和历史报告原样保留；新报告的步骤集合相应少了这三条局部记录，覆盖由 lint 汇总提供。没有增加旧路径转发层。

CI 继续通过既有 `npm run lint` 执行此门禁，只另加发现器防回归测试。默认 `npm test` 的 glob 也能发现该防回归测试；不改它的原有 fixture 和失败语义。

## 验证证据

- `node --test scripts/check-script-syntax.test.mjs`：4/4 通过，0 skip。覆盖嵌套目录/空格路径、只解析不执行、多个错误全部收集、缺失/空目录和符号链接拒绝，以及与 Node 原生递归目录枚举的 MJS 路径集合精确相等及无重复；三个退役的手选路径仍被发现。测试不依赖 `.git`，可在既有 source archive 隔离验收中运行。
- `npm run lint`：276 个 MJS（274 既有 + 2 新增）语法检查全部通过，原 ESLint 通过。
- 实际 CLI 负向注入：临时加入一个无效 `.mjs`，CLI 检查 277 个文件，报告该文件的 `SyntaxError` 并退出 1；探针在 finally 中删除，未纳入提交。
- `npm run typecheck`、`npm run build`、`git diff --check` 通过，Node v24.18.0；CI 仍使用 Node 22。
- 基线等价审计：读取上述基线的 package scripts 和 CI YAML，对比工作树；除 lint 外所有 package scripts 逐项相等，从新 CI 删除新增两行防回归步骤后，整个 YAML 与基线逐字相等。因此原 CI 的执行顺序、环境与服务装配没有迁移差异。

没有重跑需要数据库/HTTP/S3 的全量 `npm test`，也没有运行特权 Linux 验收；这些原门禁和盘点中已报告的环境限制均保留。PR 的完整原 CI 必须通过后才能交付独立复审，不合并或部署。

## 后续

PR #95 定向复审发现并复现 P2：入口仅做 `path.resolve`，在 macOS `/var`/`/tmp` 或显式 symlink 别名下，Node 的真实模块 URL 与 argv 不同，CLI 会静默成功。后续独立修复以 `realpath` 比较入口与模块，并从模块真实目录发现脚本；真实 CLI 的文件/目录别名正负向及 import 无检查副作用测试通过，防回归从 4 项扩为 6 项。目录范围仍固定为仓库 `scripts/`，不依赖 cwd 或 Git；仓库根的依赖/生成目录自然不在范围内，但没有任意名称的嵌套排除规则，`scripts/node_modules` 若出现仍会解析，符号链接目录不递归。既有受跟踪 MJS 与新增未跟踪 MJS 都在范围内，未把排除规则包装成已实现。

P0 MJS 语法子项完成；未定义变量规则与脚本语义 lint 可另开有基线的批次。P0-3 的 fixture preflight、层级与必需级别仍需明确决策；回归 runner 后续批次保留证据格式、两轮执行、checkpoint、日志汇总和外部入口，详见 Item19 执行内核记录。Local/历史 reader、领域数据、迁移文件与模型供应商边界未改动。

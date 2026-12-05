# 质量门禁与防回归基线

盘点日期：2026-11-28。范围是 package/workspace 配置、脚本、CI、测试分层、fixture、代码生成、环境变量、日志/错误边界和可自动化的架构规则。本次只新增本文件；工作区原有 `package-lock.json` 改动未触碰。

## 结论先行

- **事实：** `npm run typecheck`、`npm run lint`、`npm run build` 在 Node.js 24.18.0 / npm 11.16.0 下通过；生产依赖审计 `npm audit --omit=dev` 报告 0 个漏洞。
- **事实：** `npm test` 当前退出 1，汇总为 476 通过、129 失败、29 条件跳过。失败主要集中在需要 HTTP/数据库 fixture 的阶段测试：缺少 `DATABASE_URL_TEST`、`.env.postgres` 或 fixture URL 时出现 `ERR_INVALID_URL`/显式前置条件断言；这不能当作业务回归结论。
- **事实：** GitHub Actions 只有 `.github/workflows/ci.yml`。CI 使用 Node 22，执行 npm ci、typecheck、lint、少量 Node 测试、若干 Chrome/ PostgreSQL / RustFS 场景和 build；CI 不执行全量 `npm test`、`npm audit` 或 `npm run test:pp-v11:linux`。
- **推断：** 当前质量信号被“纯本地测试”和“需要外部 fixture 的集成测试”混在一个默认脚本中，导致裸工作区的红灯不能区分代码失败与环境未装配；CI 选择性测试又会掩盖未选入的回归。
- **待决策：** 是否把全量测试拆成明确的 unit/contract/integration/browser 入口，并规定 PR 必须全绿，还是允许没有 fixture 时显式 `skip`；这属于产品/架构门禁策略，不应只靠脚本猜测。

## 命令矩阵（本工作区实测）

| 命令 | 结果 | 证据与覆盖 | 主要限制/动作 |
| --- | --- | --- | --- |
| `node --version; npm --version` | 通过 | `v24.18.0`、`11.16.0` | CI 固定 Node 22，存在本地/CI 版本漂移；应在矩阵中明确支持范围。 |
| `npm run typecheck` | 通过（exit 0） | `tsc --noEmit`，`tsconfig.json` 开启 `strict`，包含 `src`、`server/src`、`vite.config.ts` | 只覆盖 TS/TSX；`.mjs` 测试脚本没有类型检查。 |
| `npm run lint` | 通过（exit 0） | ESLint 10 + typescript-eslint，目标为 `src server/src vite.config.ts` | ESLint 配置只匹配 `**/*.{ts,tsx}`；大量 `scripts/*.mjs` 不在 lint 范围。 |
| `npm run build` | 通过（exit 0） | `tsc -b && vite build`；Vite 转换 2,114 modules，生成 `dist/` | 没有 bundle size 阈值或产物契约；构建本身不启动 API、数据库或浏览器。 |
| `npm test` | 失败（exit 1） | Node test runner 扫描 `scripts/*.test.mjs`；476 pass / 129 fail / 29 skip | 多数失败为缺少 `DATABASE_URL_TEST`、`.env.postgres`、HTTP fixture 或对象存储/服务地址而触发的 `ERR_INVALID_URL`/必需环境断言。应先拆分测试层，再把环境失败变成可诊断的门禁。 |
| `npm run test:postgres` | 失败（exit 1） | 运行 P08.5/P09 PostgreSQL、HTTP、Workflow 测试集合 | 当前没有注入 `DATABASE_URL_TEST`，裸运行不能建立隔离数据库；脚本本身不负责自动启动 PostgreSQL。 |
| `npm audit --omit=dev --json` | 通过（exit 0） | 生产依赖：0 info/low/moderate/high/critical | 只证明生产依赖；不覆盖 dev toolchain。 |
| `npm audit --json` | 失败（exit 1） | 9 个 moderate，均在完整依赖树（当前结果） | 需要单独的依赖风险决策；不能用 `--omit=dev` 代替开发工具链审计。 |
| `npm run test:browser:*` | 本轮未运行 | 脚本普遍要求 Chrome/Chromium、临时端口、PostgreSQL，部分还要求 RustFS；CI 选择性运行其中若干 | 本地裸环境缺少统一 fixture 编排；浏览器证据脚本会写报告/截图目录，不适合作为本次只读验证。 |
| `npm run test:pp-v11:linux` | 本轮跳过 | 入口会构建镜像、创建特权容器、写 `docs/architecture/pp-v11/evidence/linux-*` | AGENTS 要求 Docker cgroup v2、私有 cgroup namespace、特权容器、1.5 GiB 限额和可用镜像仓库；运行会产生证据文件，需单独的验收工作区。 |

## 配置、脚本与测试分层

仓库是单一 npm package（没有 root `workspaces` 字段）；`server/game-engine-templates/*` 和 `skill-training/fixtures/*` 各自带有 package/lock 或引擎工程。TypeScript 采用 bundler resolution、`strict: true`、`noEmit: true`；`npm run build` 另执行 `tsc -b`。Vite 代理目标由 `FORGE_SERVER_PORT` 决定，默认 `8787`。

`package.json` 暴露约 40 个以 `test` 开头的脚本，覆盖 Node 单测/契约、PostgreSQL/HTTP 集成、Chrome 浏览器、RustFS 对象存储、性能/恢复和 Linux PP V1.1。默认 `npm test` 是按 glob 扫描所有 `scripts/*.test.mjs`，因此会把需要服务的测试和纯内存测试混在一起；`test:postgres` 又显式列出其中一批文件，存在重复执行和责任边界不清的问题。

当前可见测试资产约 129 个 `scripts` 测试文件、25 个 fixture 相关文件和 45 个 SQL/迁移文件。测试夹具主要通过环境变量传入数据库 URL、对象存储端点、临时端口、Chrome 路径和 evidence 目录；很多测试选择“缺少前置条件就失败”，另一些测试按条件跳过，语义不一致。全仓未发现专用 codegen 命令或 schema 代码生成器；模型/工具合同主要由手写 TypeScript、MJS fixture 和迁移脚本维护。

`.github/workflows/ci.yml` 的服务 PostgreSQL 使用 `postgres:17-alpine`，CI Node 版本为 22，步骤包括 `npm ci`、typecheck、lint、若干定向 Node 测试、Chrome 场景、可选 RustFS 容器和 production build。它没有执行全量 `npm test`、完整 PostgreSQL 脚本集合、依赖审计、迁移 checksum 检查、Linux cgroup 验收或覆盖率阈值。仓库没有独立部署 workflow；生产运行仍依赖服务端环境、PostgreSQL、私有 S3/RustFS、反向代理和必要的 cgroup/worker 约束。

## 环境变量、日志与错误边界

`.env.example` 明确把 TokenBox、S3、数据库、Agent/Workflow 开关和资源配额放在服务端；密钥没有使用 `VITE_` 前缀。浏览器只允许 `VITE_API_BASE_URL` 等公开配置。环境变量总量较大，但没有统一 schema 包或启动时的完整配置报告；`server/src/config/env.ts` 提供部分解析/默认值，许多模块仍直接读取 `process.env`。建议把“必需、可选、生产禁用、测试 fixture”四类配置集中为可验证合同。

代码中约有 328 处 `console.*` 调用。前端入口存在 `ModuleErrorBoundary`，可以把渲染异常降级为错误界面；没有发现统一的服务端 `uncaughtException`/`unhandledRejection` 处理器或集中日志接口。Agent/TokenBox 路径已经输出结构化 `model.invocation` 事件并记录状态、错误码、耗时和 usage，但其它 HTTP、迁移、对象存储与 worker 日志尚未统一关联 request/run/project 维度。日志策略和敏感字段脱敏应由架构决策确定，再落地为 lint/AST 与契约测试。

## 覆盖盲区、重复与无效检查

1. 全量 `npm test` 在未装配 fixture 时产生 129 个失败，当前结果不能作为单一回归信号；需要按依赖分层和显式 preflight。
2. CI 只选定向测试，未运行默认全量测试；选入的文件与 `npm test`/`test:postgres` 有交集，重复成本和覆盖归属没有机器可读清单。
3. MJS 测试/浏览器脚本不在 ESLint/TypeScript 范围；目前仅靠运行时语法和实际执行发现错误。
4. 没有覆盖率、变异测试、flaky 统计、重试/隔离报告或测试 owner 元数据；29 个条件跳过没有统一原因编码。
5. 没有自动化架构边界检查来阻止 UI 直接引入模型供应商、直接访问 PostgreSQL/S3、跨 Project 读写或把密钥打进浏览器产物。
6. 没有 bundle size、依赖许可、迁移 checksum、环境变量 schema 或部署清单的 CI gate。已有文档中记录过大 chunk、迁移和生产 cgroup 约束，但尚未全部转成每次 PR 的机器检查。

## 可机器执行的架构规则候选

以下规则不改变产品行为，可先落地；规则的允许目录和例外需在 ADR 中冻结。

| 规则 | 首选实现 | 依赖的决策 |
| --- | --- | --- |
| `src/`/UI 不得导入 TokenBox、S3、`pg` 或 server-only modules | ESLint `no-restricted-imports` 或 AST 脚本 | 明确 UI→API client→server adapter 的允许边界 |
| 前端不得读取 `TOKENBOX_*`、S3 secret、数据库 URL，禁止新增 `VITE_*KEY/SECRET/TOKEN` | AST/文本扫描 + build 产物扫描 | 确认公开配置白名单 |
| 业务代码不得直接 `console.*`，统一使用 logger；允许测试和启动诊断目录 | ESLint `no-console` 分层规则 | 日志字段、脱敏和采样策略 |
| localStorage/IndexedDB 只能由迁移/兼容 adapter 写入 | AST import/call 规则 + 兼容契约测试 | 保留哪些旧 key、迁移/回滚语义 |
| Repository/Service 的跨 Project 访问必须经过 scope validator | 类型/契约测试 + 关键路由 fixture | 项目作用域和管理员例外的最终合同 |
| Server Tool Registry 的名称、版本、输入输出 schema 必须冻结并可枚举 | TypeScript 类型断言 + JSON fixture contract test | 工具版本兼容和弃用策略 |
| SQL migration 追加、连续编号、checksum 与 `schema_migrations` 一致 | Node 校验脚本 + CI PostgreSQL job | 是否允许修复旧迁移、生产回滚方式 |
| 测试脚本声明层级和所需服务，缺环境只能显式 skip 并输出原因 | 测试 manifest + preflight CLI | PR 对 integration/browser 的必需级别 |
| `dist/` 不包含测试 launcher、fixture secret、`TOKENBOX_*` 字符串 | build 后 AST/string scan | 允许的诊断文本清单 |

需要产品或架构决策后才能执行的项目包括：是否允许 UI 直接请求特定公开 AI 能力、Local/Server adapter 的长期保留范围、真实 Provider 是否进入 CI、浏览器回归的支持矩阵、生产部署是否必须执行 PP V1.1 Linux 验收、日志保留/采样/PII 规则，以及开发依赖 moderate 漏洞的接受期限。

## 按投入产出排序的 guardrail 任务

**P0（低投入、立即降低误报）**

1. 新增 `scripts/quality-preflight.mjs`：检查 Node/npm 版本、`DATABASE_URL_TEST`、Chrome、Docker/RustFS 等前置条件，输出机器可读 JSON；把 `npm test` 拆为 `test:unit`、`test:contract`、`test:integration`、`test:browser`，缺 fixture 时不再出现成片 `ERR_INVALID_URL`。
2. 将 CI 现有定向命令写成显式测试矩阵，输出 pass/fail/skip/reason，并在 PR 摘要中标记未执行层；保留 `npm test` 作为完整本地回归而不是唯一 CI gate。
3. 把 MJS 通过 `node --check`/ESLint flat config 纳入 lint，至少覆盖 `scripts/**/*.mjs` 的语法、未定义变量和禁用 API。
4. 增加 UI/server import boundary 与浏览器密钥扫描（AST + `dist` 扫描）。

**P1（中投入、直接防止数据/架构回归）**

1. 增加 migration checksum、环境变量 schema、Server Tool Registry schema 的契约测试，并在 CI 的隔离 PostgreSQL job 中执行。
2. 为跨 Project、授权、Workflow/Asset/Canvas 引用和 localStorage 兼容路径建立最小 contract suite；每条测试声明所需 fixture 和清理策略。
3. 建立 logger 接口和错误码/请求 ID 字段，先替换服务端边界和 Agent/worker，再用 `no-console` 阻止新增散落日志。
4. 为构建产物设置可解释的 bundle size 基线和超阈值报告；先报告不阻断，稳定两轮后再阻断。

**P2（需要运维/产品投入）**

1. 把 PP V1.1 Linux、RustFS、cgroup、性能/恢复测试做成受控 nightly/release workflow，保存环境、镜像 digest、资源和清理证据。
2. 增加 flaky 追踪、失败重跑上限、测试 owner 与历史趋势；禁止用无限重试掩盖不确定结果。
3. 为真实 Provider、部署配置、日志保留和开发依赖漏洞建立单独的 release decision gate；这些不能只由 lint 或类型系统决定。

## 首批建议纳入 PR 的最小门禁

在不改变业务实现的前提下，首批应落地：`npm run typecheck`、`npm run lint`（含 MJS 语法/边界规则）、`npm run build`、纯本地 contract tests、迁移 checksum 校验、前端 secret/import boundary 扫描，以及带 preflight 的 PostgreSQL 定向测试。全量浏览器、RustFS、Linux cgroup 和真实 Provider 测试继续作为有明确环境声明的集成/发布门禁，并在结果中区分“失败”和“因环境未满足而跳过”。

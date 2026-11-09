# GitHub 上传准备检查

## 仓库状态

| 检查项 | 结果 |
|---|---|
| 项目根目录 | 当前桌面项目目录，单一 Vite / React / TypeScript 应用。 |
| Git 初始化 | 已初始化；当前分支 `main`。不应重新初始化或覆盖历史。 |
| 本地 HEAD / `origin/main` | 均为 `26be601fc40ef96621eafad5ea0a021eed87637e`（2026-11-07）。 |
| 远程仓库 | `mushui-crypto/forge-ai` 已存在，GitHub 元数据标记为 **private**；默认分支 `main`，目前只有 `main` 一个分支。 |
| 上传状态 | 当前本地新增实现尚未提交或上传。远端已有早期 Demo 历史，因此“尚未正式上传”应理解为本地这批实现还没有上传。 |
| 提交历史 | 3 个初始提交：`Initial commit`、`Initialize repository`、`Merge local initial commit`。保留历史，不重建仓库。 |
| 工作区 | 审查开始时 10 个已跟踪文件被修改，506 个非忽略未跟踪文件（约 77.4 MB）；无已暂存内容。主要新增源码、测试和文档尚未纳入索引。 |

远端 `main` 的 README 仍称项目为无后端、无真实模型的 UI/UX Demo；远端 `server/`、`src/ai/`、`src/services/`、`src/infrastructure/`、I1 报告等路径不存在。远端当前提交的 GitHub Status Checks 返回空列表，没有可核实的 CI 结果。

## 目录适用性

现有单应用布局可继续使用，不需要 Monorepo。`src/app`、`src/services`、`src/infrastructure`、`src/presentation`、`src/agent`、`src/ai` 已形成清楚的渐进模块边界；`docs/architecture`、`docs/audits`、`docs/prototypes` 提供设计和验收档案。后续上传前需界定哪些设计归档属于长期仓库内容，避免将本地素材目录、打包 SVG 和历史浏览器截图一并纳入。

## 忽略规则、构建与测试数据

- `.gitignore` 已覆盖 `node_modules/`、`dist/`、build/cache、`.env` / `.env.*`（保留 `.env.example`）、密钥文件常见后缀、根级视觉稿、`portfolio/`、`背景/`、`VberAI Studio screenshots/`、`public/assets/`；本轮另加入本机 `.impeccable/live/config.json`。
- `.env` 已确认被忽略且未跟踪；`.env.example` 是预期跟踪的模板文件。
- 本地 `dist/` 约 76 MB、`node_modules/` 约 168 MB，均被忽略；整个目录约 598 MB。不要通过 `git add -f` 或覆盖忽略规则上传这些目录。
- 没有 SQLite/数据库文件、WAL 或本地数据库快照；正式数据保存在浏览器 IndexedDB，不是项目目录文件。测试运行器和浏览器脚本是源码，不包含用户数据库。
- 审查开始时非忽略未跟踪文件合计约 77.4 MB；其中 12 个大于 1 MiB、3 个大于 5 MiB、没有大于 10 MiB。较大的未忽略内容包括 `docs/prototypes/phase-03/phase-03-svg.zip`（约 9.9 MB）、`phase-03-figma-svg.zip`（约 6.4 MB）、`svg/05-asset-lineage.svg`（约 5.3 MB）。它们属于设计导出，不是构建依赖；须确认许可与纳入必要性。
- 内容哈希发现 6 组根目录/`phase02-svg` SVG 重复、3 组被忽略目录中的图像副本，以及 `docs/audits/phase-02-04/screenshots/20-p04-final-asset-detail.png` 与 `21-p04-refresh-restored.png` 完全相同。未删除任何文件；先确认重复是否有回归证据用途。

## 隐私与提交范围

- 两份历史验收报告原有 10 个本地测试 Profile 绝对路径，本轮已改为相对图片文件名；图片链接可在仓库内复用。扫描新审查报告和这两份历史报告均未再命中个人路径。
- `docs/prototypes` 包含打包 ZIP、多个 MB 的 SVG/PNG 和截图，当前没有统一忽略规则。建议只保留可编辑原型源与必要的验收证据；不要未经许可确认就提交整套归档。
- 常见密钥扫描没有在当前 Git 3 个提交中发现私钥、GitHub Token 或非空 TokenBox Key；工作树唯一命中是测试中的假 Fixture Key。此次扫描不是完整 DLP。
- 本次没有 `git add`、提交、切换分支、清理文件、推送或调用远端写操作。

## CI 与门禁

本地 `package.json` 有 `npm test`（当前 22 个测试文件、168 个声明）和独立浏览器验收脚本；本地 CI workflow 执行 `npm ci`、typecheck、lint、build，但没有 `npm test`。服务器 `server/`、`scripts/` 也不在当前 `npm run lint` 的 ESLint 路径内。历史 I1 报告记录 168/168、类型检查、Lint、Build、浏览器验收通过；本次未重跑。上传前应让 CI 覆盖 `npm test`，并对最终提交复跑门禁。

## 上传前检查顺序

1. 确认使用当前已存在的私有 `origin`，还是另建远程；避免误把完整实现直接推入 `main`。
2. 检查 D1 / E1 截图与 JSON 是否仅包含合成数据；其本地绝对图片路径已相对化。
3. 审核 `docs/prototypes` 归档的版权/许可、重复和必要性，控制提交体积。
4. 对**计划暂存的确切文件清单**做密钥扫描、差异检查和大文件检查；仅 `.gitignore` 命中不够。
5. 增加 CI 测试步骤后，在候选分支复跑自动化、typecheck、lint、production build 和需要的浏览器回归。
6. 通过短期工作分支及 PR 审核；不要直接推送远程 `main`。


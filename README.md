# FORGE AI

FORGE AI 是面向游戏创作者的 AI 原生生产工作台。应用统一进入 Server Mode 工作区，使用服务端身份与项目 API；本地浏览器 Demo 工作空间已移除。

根地址 `/`、旧的 `?mode=server` 与 `?mode=local` 链接均进入 Server Mode；`/admin` 保留站点管理入口，无需配置环境变量选择工作区。以下早期演示说明作为历史记录保留，当前服务端能力以架构文档和代码为准。

## 已实现的演示

- Dashboard、项目管理和 Project Context：浏览项目、编辑上下文。
- Creative Workspace 和无限画布：模拟 Game Director 任务、预置游戏试玩、对象编辑、平移缩放、撤销及画布对象任务；画布结果为本地副本。
- Asset Library、资产详情和 Asset Review：演示资产版本、检查与审核。
- Workflow Studio 和 Export Center：共享模拟任务状态；高级工作流新运行关联统一 TaskRun，旧记录只读保留。导出只生成演示记录。
- 创作者社区 V1.3：浏览、发布、模拟购买与复用、资源和版本管理。[原型说明与截图](docs/prototypes/community-v1.3/README.md)。社区状态仅在当前页面会话中保留，副本是演示记录。

AI 生成复用演示素材；工作流执行为模拟，资产导出只记录操作，均不调用真实服务或生成实际交付文件。

## 技术栈

React 19、TypeScript、Vite、Tailwind CSS、Radix UI、shadcn/ui 风格组件和 Lucide 图标。使用 npm 锁文件管理依赖。

## 本地开发

需要 Node.js 22.13+（22.x）或 Node.js 24+ 和 npm。

```sh
npm ci
npm run dev
```

在终端显示的地址打开应用。代码检查和生产构建：

```sh
npm run typecheck
npm run lint
npm test
npm run test:browser # 需要 Chrome 或设置 CHROME_BIN
npm run test:browser:p05 # Workflow、项目隔离和旧记录回归
npm run build
npm run preview
```

生产构建输出到 `dist/`。`npm test` 运行任务模拟及工作流模型测试。

## 目录

```text
src/App.tsx                  页面、演示数据和主要状态
src/components/ui/           通用 UI 组件
src/components/canvas/       画布交互与样式
src/lib/                     共享工具
src/index.css                全局样式与现有设计变量
public/assets/               本地演示素材（不纳入仓库）
docs/                        架构审查与开发路线
.github/workflows/           CI 配置
```

## 当前状态

Demo 数据存于浏览器 localStorage，清理站点数据会删除本地修改，不适合存放真实生产数据。路由使用 URL hash。详见 [架构审查](docs/architecture/README.md)、[Agent-native 原型审查](docs/architecture/agent-native-audit.md)、[P05 执行架构](docs/architecture/p05-task-run-workflow.md)与[开发路线](docs/roadmap/README.md)。

本地演示图片及品牌 SVG 不纳入仓库。克隆后需自行提供 `public/assets/` 中对应素材，否则部分图片和品牌标识无法显示；本机已有素材不受影响。不要提交密钥、凭据或真实用户数据。大型设计导出与参考截图默认不纳入 Git；未来大型生成素材使用对象存储。外部字体通过 Google Fonts 加载，离线时使用回退字体。
## TokenBox 本地配置

复制 `.env.example` 为 `.env`，分别填写 `TOKENBOX_LLM_API_KEY` 与 `TOKENBOX_IMAGE_API_KEY`，并为两种用途配置 `TOKENBOX_LLM_MODEL_ID`、`TOKENBOX_IMAGE_MODEL_ID`。`TOKENBOX_BASE_URL` 指向 TokenBox API 根地址（支持带 `/v1`）；这些配置只由服务端读取，密钥不要使用 `VITE_` 前缀。开发时运行 `npm run dev`；生产预览先运行 `npm run build`，再运行 `npm start`，并通过 HTTPS 反向代理部署 Node 服务。

真实模型调用由 Server Mode 的项目 Agent Runtime 执行，使用独立的 LLM 和 Image 配置。旧实验 Gateway 的 `/api/ai/*` 已退出 Server 和 Vite 代理装配。

## 游戏引擎起步工程

在 Server Mode 的「项目管理 → 游戏工程」选择 Godot、Phaser 或 Cocos Creator 即可下载可编辑源码。三份工程都包含一个原创的 2D 收集关卡。下载和本机构建使用固定模板，无需模型配置。

开发者也可从仓库初始化和构建工程。下例的项目、输出目录均应是尚未创建的目录。

```sh
npm run game:engine -- list
npm run game:engine -- init phaser ./my-game
npm run game:engine -- build phaser ./my-game ./my-game-web
```

| 引擎 | 工具链 | 本机构建产物 |
| --- | --- | --- |
| Godot | Godot 4 和对应版本的 Web 导出模板。使用 PATH 中的 `godot`，或用 `FORGE_GODOT_BIN` 指定可执行文件绝对路径。 | Web 目录，用静态 HTTP 服务打开 `index.html`。 |
| Phaser | Node.js 和 npm。起步工程包含锁定的 Phaser、Vite 依赖。 | Web 目录，用静态 HTTP 服务打开 `index.html`。也可在解压的工程内运行 `npm ci` 和 `npm run dev` 本地试玩。 |
| Cocos Creator | Cocos Creator 3.8，`FORGE_COCOS_BIN` 指向编辑器的可执行文件，需要编辑器运行环境。可用 `FORGE_WECHAT_APP_ID` 指定微信小游戏 AppID。 | 微信小游戏目录，用微信开发者工具导入。未指定 AppID 时使用 Cocos 文档提供的测试 AppID。 |

CLI 在临时目录构建本机可信的工程，成功后写入新的输出目录。项目页只分发起步工程，云端构建及 Game Director 修改工程需要后续接入。

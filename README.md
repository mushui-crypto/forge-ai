# FORGE AI

FORGE AI 是面向游戏创作者的 AI 原生生产工作台。当前项目是单应用 UI/UX Demo，使用模拟数据和浏览器本地存储，不连接真实模型、后端或生产数据库。

## 已实现的演示

- Dashboard、项目管理和 Project Context：浏览项目、编辑上下文。
- Creative Workspace 和无限画布：演示创作、对象编辑、平移缩放、撤销及 Agent 操作预览。
- Asset Library、资产详情和 Asset Review：演示资产版本、检查与审核。
- Workflow Studio 和 Export Center：演示流程配置、执行状态和导出记录。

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
npm run build
npm run preview
```

生产构建输出到 `dist/`。当前没有自动化测试套件。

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

Demo 数据存于浏览器 localStorage，清理站点数据会删除本地修改，不适合存放真实生产数据。路由使用 URL hash。详见 [架构审查](docs/architecture/README.md)与[开发路线](docs/roadmap/README.md)。

本地演示图片及品牌 SVG 不纳入仓库。克隆后需自行提供 `public/assets/` 中对应素材，否则部分图片和品牌标识无法显示；本机已有素材不受影响。不要提交密钥、凭据或真实用户数据。大型设计导出与参考截图默认不纳入 Git；未来大型生成素材使用对象存储。外部字体通过 Google Fonts 加载，离线时使用回退字体。

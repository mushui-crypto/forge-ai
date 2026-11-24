# PERF-01 Workspace 性能报告

对照 `origin/main` 的 `f80eb440f3dfc6a2cdc3cd342aa45f2909c0356a`。测量时间为 2026-11-24，使用同一台 Apple Silicon Mac、Node 24、Vite 6.4.5 和 Chrome 158.0.8127.88。前后均使用生产构建。浏览器使用隔离的本地项目 fixture 和受控网络，没有调用付费模型。

## 依赖与拆分

```mermaid
flowchart LR
  subgraph Before[main]
    A[index] --> B[Workspace 847 kB]
    B --> C[Canvas、Workflow、项目视图、Agent 计划、导出]
    B --> T[Trace 共享包]
  end
  subgraph After[PERF-01]
    X[index] --> Y[Workspace 346 kB]
    Y --> U[首页、会话、项目选择、公共控件]
    Y -. 选择画布 .-> V[Canvas]
    Y -. 选择 Workflow .-> W[Workflow 管理与编辑器]
    Y -. 打开对应视图 .-> Z[项目详情、Trace、计划详情、导出]
  end
```

| 业务域 | 入口和初始化 |
| --- | --- |
| Workspace / Game Agent | `main.tsx` 按路径加载 `ServerModeWorkspace` 或 `SiteAdminWorkspace`。Workspace 保留会话、项目与草稿列表、路由、权限、`CreationHome` 和共享 `Director`。首页读取最近资产。 |
| Canvas | 项目进入时加载 `CanvasWorkspaceView` 和执行面板，并行读取 Canvas 列表及文档。草稿通过 `DirectCanvas` 加载，沿用原保存队列、视口键和草稿路由。连接、投影与生成轮询仍随 Canvas 挂载。 |
| Workflow | 打开管理时加载 `WorkflowManagement`。目录、定义、执行与修订继续按现有查询条件读取。Canvas 内的 Workflow 编辑器在打开对话框后加载。 |
| Agent 计划及 Trace | `TaskPlanReview` 随任务详情加载。`AgentTraceViewer` 随 Trace 或入口渲染加载，保留入口原有权限探测。当前对话、提交收据和任务控制沿用已有逻辑。 |
| 项目详情、成员、导出 | `ProjectDashboard`、`ProjectGameOverview`、成员管理和导出视图各在对应页面加载。项目列表和项目选择仍属于公共入口。 |
| 资产库和素材 | 全局资产库与首页共用卡片渲染，项目资产、素材与上传状态仍位于 Workspace。列表、版本和预览 API 按已有页面和操作触发。 |
| 账户、社区、平台管理 | 账户操作仍在 Workspace 导航。社区和成员页沿用已有动态入口。`/admin` 保留独立入口和原有权限检查。 |

最初的 Workspace 包中，Rollup 报告的主要源码模块为 `CanvasWorkspace` 328,572 B、`ServerModeWorkspace` 190,041 B、`WorkflowDefinitionEditor` 76,811 B、`WorkflowConnections` 69,417 B 和 `CanvasManagedOutput` 50,535 B。这些是 Rollup 的模块渲染长度，最终 chunk 体积以压缩后的产物为准。第三方主要来源包括 React DOM、`tailwind-merge`、Radix Select 与 Floating UI。Radix 和 Lucide 使用具名导入，构建对其做了 Tree Shaking。锁文件有 5 个多版本包名，例如 `tslib` 与 `semver`，此次没有确认首屏存在重复加载的 React 或 Radix 运行时。构建前后的静态 chunk 依赖图均未检出环。这个检查以构建产物为范围。

`ServerModeWorkspace` 原 CSS 主要包含 Canvas、Workflow 和项目公共布局。现在 Vite 随对应模块加载业务样式，Canvas 工作区保留独立 CSS，Workflow 的管理页和 Canvas 内编辑器复用同一 CSS 文件。任务创建表单保留所需样式。全局 CSS 产物体积一致。静态扫描无法判定动态 class 是否无用，本轮保留现有规则和设计令牌。

加载等待复用现有 Canvas 指示器和项目页状态样式。项目切页加载只替换项目面板内容。Canvas 仍按现有流程使用自己的全屏布局。旧版本或临时网络故障造成 chunk 加载失败时，当前地址自动重载一次。故障持续时提供手动重载入口并保留路由参数。

## 生产构建体积

单位为字节。路由依赖闭包包含入口及其静态依赖，同一产物只计一次。运行时动态子模块的实际请求数以浏览器为准。

| 产物 | main Raw / gzip / Brotli | PERF-01 Raw / gzip / Brotli |
| --- | ---: | ---: |
| Workspace JS | 847,214 / 260,259 / 209,415 | 345,853 / 108,781 / 91,865 |
| Workspace CSS | 208,875 / 36,542 / 30,289 | 32,272 / 6,842 / 6,036 |
| 首页 JS | 1,126,877 / 349,232 / 286,082 | 613,579 / 193,555 / 164,997 |
| 首页 CSS | 301,135 / 55,321 / 46,843 | 123,127 / 25,147 / 22,165 |
| Canvas JS | 1,126,877 / 349,232 / 286,082 | 945,824 / 299,938 / 254,007 |
| Canvas CSS | 301,135 / 55,321 / 46,843 | 240,169 / 47,228 / 41,059 |
| Workflow JS | 1,126,877 / 349,232 / 286,082 | 718,743 / 231,686 / 198,278 |
| Workflow CSS | 301,135 / 55,321 / 46,843 | 171,427 / 34,773 / 30,502 |

最大 JS chunk 从 847,214 B 降至 345,853 B，达到 Vite 默认 500 kB 的目标。构建输出 8 → 32 个 JS chunk，首页实际仍为 3 个 JS 与 3 个 CSS。Canvas 首次进入会看到一些由 Rollup 提取的小型共享 chunk。

## 浏览器测量

固定 1440×900、DPR 1、CPU 4× 降速、100 ms RTT、1.6 Mbps 下行、750 kbps 上行。生产预览分别运行在本机两个端口，复用同一个已登录账户 fixture 和同一个空项目。就绪以首页项目卡挂载为准。前后各采集 5 次清缓存导航和 5 次热导航，报告中位数。模块切换另采 3 组，计时从点击到对应视图挂载。

| 指标 | main | PERF-01 | 变化 |
| --- | ---: | ---: | ---: |
| 首页冷启动就绪 | 9,895 ms | 7,550 ms | −23.7% |
| 首页热启动就绪 | 866 ms | 848 ms | −2.1% |
| 冷 FCP | 7,140 ms | 6,508 ms | −8.9% |
| 冷 LCP | 9,876 ms | 7,488 ms | −24.2% |
| 热 FCP / LCP | 320 / 864 ms | 304 / 768 ms | −5.0% / −11.1% |
| 冷启动 ScriptDuration | 111 ms | 74 ms | −33.7% |
| 热启动 ScriptDuration | 82 ms | 54 ms | −34.6% |
| 冷启动 TBT 估算 | 0 ms | 0 ms | — |
| 冷启动长任务数 / 总时长 | 0 / 0 ms | 0 / 0 ms | — |
| 冷 CLS | 0.000074 | 0.000074 | — |
| 冷启动请求数 | 25 | 25 | — |
| 首屏实际 JS gzip | 349,232 B | 193,555 B | −44.6% |
| 首屏实际 CSS gzip | 55,321 B | 25,147 B | −54.5% |
| Canvas 首次进入 / 再次进入 | 428 / 357 ms | 1,217 / 358 ms | +789 / +1 ms |
| Workflow 首次进入 / 再次进入 | 80 / 61 ms | 384 / 64 ms | +304 / +3 ms |

首屏 gzip 为 Chrome Resource Timing 的压缩正文，热缓存样本仍保留正文体积字段。ScriptDuration 来自 CDP，度量脚本执行，未单独度量编译或解析耗时。TBT 估算由 FCP 后采集窗口内的长任务计算。指标随主机负载波动，样本保存在 [浏览器测量数据](perf-01-browser-evidence.json)。

首页保持原有业务请求。fixture 最近一组冷测中，会话、项目、草稿与最近资产的单次已完成请求约 106–126 ms，包含模拟网络延迟。这里未测实际后端或模型延迟。首页网络没有 Canvas、Workflow、Trace 的 JS 或 CSS 请求。打开 Canvas 和 Workflow 后，每个主 JS chunk 在该文档中各请求一次，来回切换复用模块。Workflow 样式可在首次 Canvas 中被共用。首次切换仍有真实的下载和执行成本，尤其是 Canvas。

## 回归和发布

| 检查 | 实际结果 |
| --- | --- |
| Typecheck、Lint、生产构建、Git Diff Check | 通过。生产构建没有 500 kB chunk 告警。 |
| 相关 Canvas 和 Workflow 单测 | 30 项中 29 通过、1 跳过、0 失败。 |
| 全量 `npm test` | 接入专用本地 PostgreSQL 与测试存储后，736 项中 713 通过、9 跳过、14 失败。失败涉及 4 个历史迁移 fixture 的端口限制，以及后端 Trace、知识 fixture、调度、Worker、默认项目等断言。此次全量未达到通过门槛。 |
| 生产预览 fixture | 首页进入、项目列表、Canvas 打开、Canvas 与 Workflow 重复切换通过。Canvas 内编辑器只在打开后下载，弹窗样式和 Escape 放弃确认正常。浏览器后退回 Canvas、前进和刷新恢复 Workflow，保留项目选择。切换未出现未捕获异常或浏览器错误。 |
| Chunk 加载失败模拟 | 阻断 Workflow chunk 时自动重载一次。解除阻断后恢复原项目和页面。持续阻断时显示手动重载入口，未发生自动循环。 |
| 现有 Agent、素材、Canvas 浏览器脚本 | Agent 计划覆盖创建、修订、验证和确认，执行断言失败。素材列表筛选后的分页、Canvas Execution 测试项目入口超时。这三处均在同一台机器的 main 上复现。 |

`npm run perf:bundle` 在内存中构建并显示关键入口的 Raw、gzip、Brotli、依赖与主要模块。对比已纳入版本管理的优化后快照。最大 chunk 超过 500 kB，或首页、Canvas、Workflow 的 gzip 相较快照增长超过 5% 时发出提示。可用 `--json=/tmp/forge-bundle.json` 导出明细。评审确认有意调整预算后，可用 `npm run perf:bundle -- --snapshot` 更新快照。该命令没有接入强制 CI 阻断。

仍待继续验证已登录生产环境的完整 Agent 流式响应、项目上下文写回、后台任务跨页和实际媒体预览。建议合并前完成这些回归并用代表性项目复测 Canvas 首切。首页下载预算优先保留，再根据使用频率与真实网络数据评估仅对 Canvas 导航的意图预加载，并继续拆出仍位于 Workspace 内部的资产与素材视图。针对 Canvas 高频交互和 Agent 流式响应，先对真实项目做 React Profiler 采样，再决定是否改动状态边界。

发布时保留上一版本带 hash 的静态资源，缩短入口 HTML 的缓存时间。部署前验证旧页面跨版本切换 Canvas 和 Workflow 的恢复路径。

| 阶段 | 提交 |
| --- | --- |
| A 基线和报告器 | `18f18bd` |
| B Workspace 路由拆分和失败恢复 | `49a965a` |
| C Workflow 编辑器和样式 | `20cb9b9` |
| D 并行加载和局部等待 | `a1776e8` |
| E 资源核查 | `eef9e48` |
| F 任务表单样式、回归和性能报告 | `7cbe8e3`、`2707904` |

分支为 `codex/perf-01-workspace-optimization`。[草稿 PR #55](https://github.com/mushui-crypto/forge-ai/pull/55) 供审查，发布前回归见上表。

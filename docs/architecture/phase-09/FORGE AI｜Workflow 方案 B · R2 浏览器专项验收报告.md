# FORGE AI｜Workflow 方案 B · R2 浏览器专项验收报告

2026-11-20（北京时间）。候选基线为 `codex/workflow-detail-and-resolution`，HEAD `69751969bdfabb736316aef798ba32102e3fdcc5`。开工时 96 个已跟踪文件有改动、Git 状态列出 99 个未跟踪条目、0 个暂存文件。验收以当时的工作区为基线，保留已有变更。 [全阶段最终验收](FORGE%20AI｜Workflow%20方案%20B%20全阶段最终验收报告.md) · [R1 阻断项修复](FORGE%20AI｜Workflow%20方案%20B%20·%20R1%20阻断项修复报告.md)

**R3 判定：云端模式候选具备进入 R3 的条件。** W02、W03、阶段 C 与用户 Finder 实测均已完成。本轮停在 R2。

## 1. 测试环境与 Chrome 版本

macOS **26.6.2**（ARM64），Google Chrome **158.0.8127.37**，Node **24.18.0**。使用回环服务、独立临时 Chrome profile 和隔离数据库。W02 使用独立 PostgreSQL 17 和私有 RustFS 桶，W03 与阶段 C 分别使用独立 PostgreSQL 16.14。阶段 C 的图片参考与局部画布测量使用测试响应，所有生成仅用桩 Provider。真实付费派发 **0 次**。宽度覆盖桌面 1440 CSS px 和 390 CSS px。

| 项目 | 状态 | 诊断与验证方式 |
| --- | --- | --- |
| macOS 钥匙串弹窗 | 通过（测试启动配置） | 用户报告弹窗在临时 profile Chrome 启动时复现。本轮暂停启动并核对进程，给仓库内 44 个临时 profile 启动点补齐或确认已有 `--use-mock-keychain`。该参数仅在 macOS 测试进程生效。已复跑的临时 Chrome 使用此参数，钥匙串设置未更改。 |
| 清理 Cookie / CDP 导航超时 | 通过（自动化） | 原 W03 首次卡在 `Network.clearBrowserCookies`，阶段 C 初次复现 `Page.navigate` 超时。W03 为两种宽度分别启动干净 profile，W02 使用实际退出登录切换账号。共享夹具绑定明确的新页面目标，并等待目标 URL 与文档就绪。CDP 命令超时时间保持原值。 |
| 文件选择器等待 | 通过（自动化） | 390px 的顶部工具条可横向滚动。夹具先滚动真实菜单控件到可见位置，再以命中测试确认点击点，实际点击后等待 Chrome 的文件选择器事件。 |
| 截图目录 | 通过（自动化） | 夹具在写入截图前创建证据目录。 |
| Local Mode 启动 | 通过（自动化） | 使用隔离 Vite 复跑本地画布、C02-02、C02-03 和 Canvas History。各脚本的结果见第 6 节。 |

Chromium 官方测试启动器同样在 macOS 追加 mock-keychain 参数，防止权限弹窗阻塞测试。 [Chromium 测试启动配置](https://chromium.googlesource.com/chromium/src/+/c523d20e1db8fb7fc003686f336b958605e8a58f/chrome/test/base/test_launcher_utils.cc)

## 2. 实际修改文件

| 文件 | 范围 |
| --- | --- |
| [CanvasWorkspace.tsx](../../../src/components/canvas/CanvasWorkspace.tsx) | 缩到 390px 时保持右侧面板可用并收起左侧图层或资源面板。生成居中的可见区域计入左侧标尺，保留当前 Zoom。 |
| [WorkflowConnections.tsx](../../../src/components/canvas/WorkflowConnections.tsx)、[workflow-connections.css](../../../src/components/canvas/workflow-connections.css) | 窄屏右侧面板打开时，版本升级提示随右栏内容布局，给标签和关闭按钮留出点击空间。升级仍需显式操作。 |
| [Chrome 共享夹具](../../../scripts/lib/workflow-fixture-chrome.mjs)、[画布操作夹具](../../../scripts/lib/canvas-browser-controls.mjs) | 临时 profile、CDP 就绪、实际点击命中、文件选择器事件和截图目录。 |
| [W02](../../../scripts/w02-direct-canvas.test.mjs)、[W03](../../../scripts/w03-output-promotion.test.mjs) | 私有草稿图片验收与更稳定的登录/重载、历史 Promotion 与素材预览交互。 |
| [阶段 C](../../../scripts/workflow-canvas-output-c-browser.test.mjs)、[Canvas C2](../../../scripts/canvas-c2-browser.mjs) | 阶段 C 初始导航与窄屏面板回归。C2 增加 PNG/JPEG/WebP 合成拖放、坐标、画布数量、文件可解码与页面地址断言。 |
| [C02-02](../../../scripts/p09-c02-02-browser.mjs)、[C02-03](../../../scripts/p09-c02-03-browser.mjs)、[F1](../../../scripts/f1-workflow-browser.mjs)、[Canvas History](../../../scripts/canvas-history-browser.mjs) | 按当前页面入口与选择器校准，保留可达用户路径的交互断言。 |
| 其余 38 个直接启动临时 Chrome 的脚本 | 仅增加 macOS `--use-mock-keychain` 参数。完整清单见末尾。 |
| 本报告 | 结果和验收范围。 |

## 3. W02 私有草稿

| 验收项 | 状态 | 证据 |
| --- | --- | --- |
| 登录、进入草稿、文件入口 | 通过（自动化） | 无既有项目的测试账号，通过实际登录、项目入口和「即兴创作」进入草稿。实际点击「文件 → 导入」，Chrome 返回 `Page.fileChooserOpened`。 |
| 系统选择器、PNG/JPEG/WebP 与多选 | 通过（自动化） | 截获 Chrome 真实选择器事件，由 CDP 提交三种有效图片文件。三张图片成功解码并保存在草稿。选择器由自动化控制。 |
| 单图 2 MiB | 通过（自动化） | 合法 PNG 恰好 2 MiB 成功保存。多 1 字节的 PNG 显示错误且未提交上传请求。 |
| 私有存储、刷新和重新打开 | 通过（自动化） | 私有桶三种格式回读字节摘要一致，匿名访问受限。刷新和返回草稿列表再打开后读取同一素材引用。 |
| 390px | 通过（自动化） | 桌面与 390px 的完整测试通过。窄屏实际导入图片并在刷新后读取，页面无横向溢出。 |
| 云端默认入口、空草稿拖放 | 通过（自动化） | 隔离云端构建从根地址登录，无项目账号打开「即兴创作」。缩放后以 Chrome CDP 拖入 PNG、JPEG、WebP。三个文件按落点创建不同的图片对象，只有三次图片写入，主框架无跳转，刷新后读回同三个对象。 |

## 4. W03 Output Promotion

| 验收项 | 状态 | 证据 |
| --- | --- | --- |
| Text 执行与历史选择 | 通过（自动化） | 1440px 与 390px 均生成两次 Text，显式选定历史结果。 |
| 手动 Promotion 与固定 AssetVersion | 通过（自动化） | 手动保存所选历史结果。模拟保存成功响应丢失后，用原意图重试并确认唯一 AssetVersion。权限与幂等由现有 API 子用例覆盖。 |
| 素材预览打开、关闭 | 通过（自动化） | 两种宽度均在素材详情打开正确的历史字节，再以 Chrome 鼠标点击关闭。夹具等待实际命中预览内关闭控件，并以目标对话框消失为完成。此前卡顿在本轮未复现为产品缺陷。 |
| 刷新、返回画布与历史恢复 | 通过（自动化） | 刷新资产详情仍可读取固定版本，关闭预览并回画布后恢复所选历史文本和已保存资产状态。 |

## 5. 画布交互

| 验收项 | 状态 | 证据 |
| --- | --- | --- |
| 自动居中 | 通过（自动化） | 使用项目画布组件与可控生成响应。真实 DOM 上分别验证远离视口的横/竖占位及稍后提交的结果进入可见区域。目标中心偏差小于 1 CSS px，Zoom 保持 75%。重开既有结果不跳转，持续轮询和重命名历史结果不再次移动视口。 |
| 横/竖画幅 Loading 与减少动效 | 通过（自动化） | 桌面横竖画幅比例与输入一致，脉冲层的四边覆盖节点内部并由节点裁剪。390px 模拟 `prefers-reduced-motion` 时背景保留，动画名为 `none`，仍保持 Zoom 并完成居中。 |
| 窄屏面板 | 通过（自动化） | 原版在桌面两侧面板开启时切入 390px，左右覆盖层重叠，居中的占位处于面板后。修复后保留右面板，左侧收起。390px 从资源切换至属性也只保留一个面板。生成内容在左标尺内侧可见。 |
| Workflow 新版本提示 | 通过（自动化） | 修复 390px 下 v2 提示遮住属性和 Workflow 标签。修复后提示位于标签下方，实际点击可切换标签，升级按钮可命中，原 v1 绑定保持固定。 |
| 外部点击、Escape、选择器取消恢复 | 通过（自动化） | W02 实际鼠标点击菜单外和发送 Escape，确认菜单关闭。Chrome 选择器事件触发后由 CDP 提交空选择模拟取消，随后可正常重新打开并导入。 |
| CDP 图片拖放 | 通过（自动化） | 本地已建项目画布和云端「即兴创作」空草稿均覆盖 PNG、JPEG、WebP。核对三个不同对象、文件解码、正确世界坐标和原页面地址。 |
| Finder 实际跨应用拖放（无项目本地自由画布） | 未通过（用户实测） | 用户拖入后看到「画布服务尚未就绪」。临时本地预览打开的是无项目自由画布，页面接受了文件，但导入没有可保存图片的项目文档。已停止这次临时预览。 |
| Finder 实际跨应用拖放（云端即兴创作） | 通过（用户实测） | 2026-11-20，当前未部署候选的隔离云端模式预览中，用户从 Finder 测试 PNG、JPEG、WebP 后，在本验收对话反馈「drop三个都测试通过」，并说明「不用核对」。三种格式以该人工反馈为验收证据。坐标、页面导航、唯一对象和刷新恢复由第 3 节的 Chrome 自动化覆盖。 |

## 6. 旧 Chrome 回归

| 路径 | 状态 | 最终结果与入口/合同变更 |
| --- | --- | --- |
| C02-02 Server Mode | 通过（自动化） | 17 项。通过项目列表进入现有画布，实际拖拉连接与键盘选择，验证曲线随布局变化、缩放/平移、删除、保存、刷新、冲突和故障恢复，以及 390px 编辑和角色权限。普通画布引用用两个未绑定图层覆盖。旧的正式 Input 到未绑定图层的引用预期不适用，当前正式输入规则要求数据端口。 |
| C02-02 Local Mode | 通过（自动化） | 6 项。按当前本地入口验证连线、全局 Undo/Redo、布局 Undo 保留固定绑定、刷新、390px 和 Ashfall 隔离。用持久化坐标与 revision 证明保存完成。 |
| C02-03 默认 | 通过（自动化） | 15 项。通过当前项目 Workflow 列表启动，覆盖 Worker 离线排队、刷新时 Run 不重复、独立 Worker 执行、节点详情、版本固定、取消、跳过、失败及权限。390px 实际点击属性和 Workflow 标签，验证 v2 升级按钮可命中、启用。未执行升级时，API 仍返回三条固定 v1 的绑定。 |
| C02-03 三节点 | 通过（自动化） | 3 项。选中图层的上下游连线、Worker A → B → C 实际传值、删除 B → C 后重新运行。 |
| F1 Workflow | 通过（自动化） | 1 组，含 Definition 新建/修改/复制/删除、依赖执行、审批/修改请求/拒绝、重试、幂等、双标签页冲突、刷新和项目隔离。更新过时的审批空态选择器。 |
| Canvas History | 通过（自动化） | 2 组。Local 连续历史、文本 ID 稳定、Redo 失效。Server 待保存门禁、图片引用、冲突恢复和 Viewer 写入限制。切换登录状态后明确等待项目列表完成加载。 |
| 旧入口与控件 | 不适用 | C02-03 默认路径的独立预检按钮、浏览器单节点/依赖执行范围、旧 Run/Node Retry 占位、旧画布列表。三节点路径的旧服务端流程列表和整组定位。当前入口仍覆盖完整 Run 和节点结果，相关旧控件不计入通过或跳过。 |

## 7. 测试统计

仅统计最终复跑。Node 计数以运行器输出为准，包含运行器计入的父测试。独立 CLI 按明确输出的验收检查组计数。三项工程命令按退出码计数。各行分开统计。

| 最终运行 | 单位 | 总数 | 通过 | 失败 | 跳过 | 取消 | 状态 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| W02 Chrome（云端默认构建） | Node 测试 | 4 | 4 | 0 | 0 | 0 | 通过 |
| W03 Chrome | Node 测试 | 4 | 4 | 0 | 0 | 0 | 通过 |
| 阶段 C Chrome | Node 测试 | 4 | 4 | 0 | 0 | 0 | 通过 |
| 画布居中和 Loading | Node 测试 | 3 | 3 | 0 | 0 | 0 | 通过 |
| Canvas C2 图片导入与 CDP 拖放 | CLI 检查组 | 3 | 3 | 0 | 0 | 0 | 通过 |
| C02-02 Server 和 Local | CLI 检查组 | 23 | 23 | 0 | 0 | 0 | 通过 |
| C02-03 默认和三节点 | CLI 检查组 | 18 | 18 | 0 | 0 | 0 | 通过 |
| F1 Workflow | CLI 检查组 | 1 | 1 | 0 | 0 | 0 | 通过 |
| Canvas History | CLI 检查组 | 2 | 2 | 0 | 0 | 0 | 通过 |
| Typecheck、Lint、Production Build | 命令 | 3 | 3 | 0 | 0 | 0 | 通过 |
| 临时 Chrome 启动脚本 | `node --check` | 44 | 44 | 0 | 0 | 0 | 通过 |
| Finder 跨应用拖放（无项目的本地预览） | 人工 | 1 | 0 | 1 | 0 | 0 | 未通过 |
| Finder 跨应用拖放（云端即兴创作） | 人工格式检查 | 3 | 3 | 0 | 0 | 0 | 通过 |
| 721 项全量、真实付费生成、生产验证 | 本轮范围 | — | — | — | — | — | 不适用 |

阶段 C 同时复跑了 B/C 历史版本、连接方向与 D1/D2 浏览器路径。W02/W03 的测试包含各自定向 API 子用例。本轮产品调整在前端，测试未扩大到后端全量回归。

### 首轮问题与复跑结论

| 初次失败 | 分类 | 处理 |
| --- | --- | --- |
| W03 Cookie 清理卡住，阶段 C 的 CDP 导航超时 | 前轮已知，R2 复现于浏览器夹具 | 各宽度使用独立 profile，导航绑定正确的目标，等待文档和路由稳定。 |
| W02 文件选择器、Canvas History 项目卡片与阶段 C 键盘焦点 | 夹具时序和真实命中位置 | 等待 Chrome 选择器事件、项目列表和实际命中。保留键盘操作。最终复跑通过。 |
| W03 素材预览关闭 | 前轮已知待证明 | 新夹具实际点击 scoped 关闭按钮，两种宽度均关闭成功。 |
| 云端拖放补测起初卡在窄屏退出登录和图片列表顺序 | 夹具入口与断言 | 切回桌面宽度后退出登录。对照持久化图层的横坐标和类型校验落点。最终复跑通过。 |
| 390px 左右面板挡住生成占位，版本升级提示挡住标签 | R2 在真实页面复现的产品缺陷 | 窄屏收起另一侧面板、居中计入标尺、升级提示随右栏内容布局。三项定向证据见第 5、6 节。 |

复核日志和截图保存在本机临时目录。W02 `/tmp/forge-r2-w02.chDaAc/logs/` 下的 `run-inspector`、`run-cloud-verified`，W03 `/tmp/forge-r2-w03.3bf6en/logs/notice-final`，阶段 C 及画布 `/tmp/forge-r2.eR2hKD/logs/` 下的 `c-final-ui`、`geometry-final-ui`、`canvas-drop-final-ui`，旧 Chrome `/tmp/forge-r2-legacy.zxZmr0/logs/` 下的 `c02-02-patch-final`、`c02-03-patch-final`、`c02-03-nodes-patch-final`、`f1-patch-final`、`history-hydration-final`。临时证据受系统清理周期影响。

## 8. 遗留问题与风险

- **未通过（历史本地预览）** 无项目的本地自由画布导入图片时缺少可保存的项目文档。第 5 节保留该次结果和云端候选的用户实测结果。
- **通过（构建检查）** 临时本地预览以独立进程启动，已停止 `127.0.0.1:5173`。使用 `VITE_FORGE_CLOUD_ONLY=true` 的隔离生产构建在根路径进入云端工作区。入口源码和 Vite 配置无改动。
- **通过（测试启动配置）** 已验证 R2 使用的临时 Chrome 进程带 mock-keychain 标志。44 个启动脚本均通过语法检查，业务场景复跑限于本报告列出的路径。已经打开的系统对话框由 macOS 管理，钥匙串未被重置、解锁或改动。

## 9. R3 准入

**云端模式候选具备进入 R3 的条件。** 用户已确认云端「即兴创作」中的真实 Finder 拖放通过。本轮停在 R2，未提交、合并或部署。

## 附录 · 仅调整 macOS Chrome 启动参数的文件

- [canvas-c2-r1-browser.mjs](../../../scripts/canvas-c2-r1-browser.mjs)
- [canvas-c2-r1-fault-browser.mjs](../../../scripts/canvas-c2-r1-fault-browser.mjs)
- [canvas-c3-browser.mjs](../../../scripts/canvas-c3-browser.mjs)
- [canvas-c3-conflict-browser.mjs](../../../scripts/canvas-c3-conflict-browser.mjs)
- [canvas-c3-r1-browser.mjs](../../../scripts/canvas-c3-r1-browser.mjs)
- [canvas-c3-r2-browser.mjs](../../../scripts/canvas-c3-r2-browser.mjs)
- [canvas-text-browser.mjs](../../../scripts/canvas-text-browser.mjs)
- [d01-a-browser.mjs](../../../scripts/d01-a-browser.mjs)
- [d1-asset-browser.mjs](../../../scripts/d1-asset-browser.mjs)
- [e1-agent-browser.mjs](../../../scripts/e1-agent-browser.mjs)
- [export-agent-native-figma.mjs](../../../scripts/export-agent-native-figma.mjs)
- [g1-review-browser.mjs](../../../scripts/g1-review-browser.mjs)
- [h1-export-browser.mjs](../../../scripts/h1-export-browser.mjs)
- [i1-production-browser.mjs](../../../scripts/i1-production-browser.mjs)
- [infrastructure-b02-browser.mjs](../../../scripts/infrastructure-b02-browser.mjs)
- [infrastructure-b03-browser.mjs](../../../scripts/infrastructure-b03-browser.mjs)
- [infrastructure-browser.mjs](../../../scripts/infrastructure-browser.mjs)
- [p045-b04-browser.mjs](../../../scripts/p045-b04-browser.mjs)
- [p045-b06-01-browser.mjs](../../../scripts/p045-b06-01-browser.mjs)
- [p045-project-browser.mjs](../../../scripts/p045-project-browser.mjs)
- [p045-project-empty-browser.mjs](../../../scripts/p045-project-empty-browser.mjs)
- [p045-r1-browser.mjs](../../../scripts/p045-r1-browser.mjs)
- [p085-a-browser.mjs](../../../scripts/p085-a-browser.mjs)
- [p085-c1-browser.mjs](../../../scripts/p085-c1-browser.mjs)
- [p085-c2-browser.mjs](../../../scripts/p085-c2-browser.mjs)
- [p085-c4-browser.mjs](../../../scripts/p085-c4-browser.mjs)
- [p085-d-browser.mjs](../../../scripts/p085-d-browser.mjs)
- [p085-d-generated-asset-browser.mjs](../../../scripts/p085-d-generated-asset-browser.mjs)
- [p085-e-browser.mjs](../../../scripts/p085-e-browser.mjs)
- [p085b-export-browser.mjs](../../../scripts/p085b-export-browser.mjs)
- [p09-c01-g01-browser.mjs](../../../scripts/p09-c01-g01-browser.mjs)
- [p09-c02-00-browser.mjs](../../../scripts/p09-c02-00-browser.mjs)
- [p09-c02-04a-browser.mjs](../../../scripts/p09-c02-04a-browser.mjs)
- [p09-c02-04b-promotion-browser.mjs](../../../scripts/p09-c02-04b-promotion-browser.mjs)
- [p09-c03-text-browser.mjs](../../../scripts/p09-c03-text-browser.mjs)
- [p09-d4-r2-live-browser.mjs](../../../scripts/p09-d4-r2-live-browser.mjs)
- [p09-e1a-browser.mjs](../../../scripts/p09-e1a-browser.mjs)
- [phase-02-04-audit.mjs](../../../scripts/phase-02-04-audit.mjs)

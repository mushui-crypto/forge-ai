# ADR · Workflow 编辑前置条件与保存后刷新

2026-12-01，以远端 main `66d287e476cca4e690cfce738a62db7dba8676f1` 为基线。本地候选待独立复审。

## 归属与调用方

采用现有 `useServerCanvasController`。它已经持有两种实际保存队列、按渲染捕获的文档、串行读取结果及绑定重载状态。编辑开始时读取实时 pending，返回调用方渲染时收到的 revision。保存后等待原队列读取画布，读取成功且实例仍挂载时触发一次绑定刷新。删除 DirectCanvas 与 CloudCanvas 的四个页面包装函数。

另一方案把操作放进 `useProjectWorkflowNodes`。该 hook 管理节点草稿、作者锁、输出列表与执行输入，不掌握画布读取是否成功。它需要额外接入两种队列和绑定刷新，并向页面编辑器及库操作重新导出公共方法。controller 方案沿用 hook 现有两个回调参数。

|实际消费者|约束和路径|
|---|---|
|两页的 useProjectWorkflowNodes|author 进入 add、addConnectedOutput、register、changeInput、changeOutput 以及带目标的 prepareExecution。无目标执行直接取 revision。有目标时还会等待上传、读取绑定并复核最新图与画布。节点修改、输入草稿刷写以及有新画布 revision 的 refresh 继续在各自时点调用刷新。|
|DirectCanvas 的新建与选中 Workflow 编辑器|复用 prepareEditor 与 editorSaved。先记录定位意图，再检查 pending。已保存时取渲染 revision；空草稿在原调用栈内执行 directSave.command，POST 创建后取回执 revision。保存回调在 await 之前捕获意图，随后按 scope 与 epoch 决定定位。|
|CloudCanvas 的库和执行面板|重命名、放置、移出、Output 重跑和两个编辑器使用编辑前置条件。重命名与两个编辑器使用保存后刷新。放置重试沿用 sessionStorage 中的原请求；放置与移出继续使用返回文档。编辑器和节点入口保留既有权限、placementReady 与锁。|
|部分重叠操作|直接草稿的投影只读连接，项目投影调用 onSaved。固定 Output 的 authoring 使用已返回文档后重绑；复制定义与绑定读取重试只重载绑定。聊天、图像导入与离开提示使用各自的 pending 策略。|

## 浏览器差分与验证边界

运行 `node --test scripts/workflow-canvas-refresh-browser.mjs`。本机 Chrome 打开两个产品路由，受控 fetch 返回合成数据，测试在实际画布视图的 props 边界调用挂载的持久化与 Workflow 节点回调。Controller 与执行面板都访问 workflow-bindings，测试按调用来源记录 controller 的真实请求。

两页在 PATCH 挂起时均返回「请先等待画布保存。」。提交后旧回调返回 3，新回调返回 4。同 revision 读取成功、读取推进 revision 时各重绑一次。失败均为零次，草稿传播原错误，项目画布进入 Error 并可丢弃修改重新读取。读取挂起时通过 popstate 切换项目或草稿，旧实例卸载，迟到响应对两边均增加零次重绑，新画布返回自身 revision。基线使用同一脚本，草稿通过，项目读取失败仍多发一次重绑。候选两个入口及父项共 3 pass，0 fail，0 skip。

本地检查使用 `npm run typecheck`、`npm run lint`、`npm run build`。本次 Chrome 用例覆盖编辑角色、真实组件与受控请求时序。首次创建私有草稿、各权限角色、每个菜单的鼠标及键盘操作、延迟定位、真实后端、窄屏、全量 Linux 与生产均未逐项实跑。

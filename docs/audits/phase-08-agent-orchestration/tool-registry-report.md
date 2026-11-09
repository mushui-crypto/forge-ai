# Tool Registry 报告

| Tool | 当前行为 | 输入保护 |
|---|---|---|
| `project_context.get` | 读取当前项目摘要与上下文 | 不接受参数 |
| `canvas.list` | 列出当前项目画布文档 | 不接受参数 |
| `asset.list` | 列出当前项目资产摘要 | 不接受参数 |
| `canvas_object.create_text` | 创建文本 CanvasObject | 仅允许 documentId/text/位置/尺寸；二次读取文档以验证项目并取得最新 revision |
| `asset_specification.create` | 保存 JSON 规格素材并创建正式资产/规格 | 仅允许名称、用途、风格、引擎、约束；不接受项目 ID 或既有资产覆盖参数 |

所有工具通过已有正式 Service 执行，项目 ID 来自服务作用域而非模型参数。创建调用使用 TaskRun + 步骤派生的幂等键。工具错误写入调用记录并使 TaskRun 失败；不会执行删除或覆盖工具。

自动测试通过真实 Service Graph + IndexedDB 适配器验证两个 Tool 顺序执行、Canvas 写入及跨项目 document 拒绝。真实浏览器模型计划尚未真实执行 Tool。

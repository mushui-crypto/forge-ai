# G02-B0 参数一致性

本地 main、远端跟踪引用及远端查询均为 f0f57660693f31655cf37cdb107e0d61dbc08f18，与 G02-A 一致。远端查询绕过本机失效代理后成功。独立分支从 main 建立。

正式确认把 ServerPlanDetail 复制到 Run Detail。Runner 使用工具、输入、依赖及计划版本。普通 TokenBox Run 从第二个就绪步骤开始可由 next-step 提供同 schema 的替代输入，该校验不比较确认快照。Mock 和纯制作上下文 Run 固定使用计划输入。Director 先按消息授权生成短计划，再固定执行，另有当前画布和图像输出限制。Tool Registry 和领域服务重验资源及权限，但项目内合法 ID 仍可能超出已确认意图。TokenBox 负责外部生成，租约、幂等和 Invocation 能阻止部分重放，不能证明扣费或跨 Run 去重。诊断可由 Run Detail 与 Tool Invocation 的 input.parameters 比较，旧缺 stepIndex 时不能可靠逐步比较。

| 工具 | 方式 / 分类 | 关键参数与风险 | B1 / 最小边界 |
| --- | --- | --- | --- |
| production_brief.get | 制作上下文固定，A | planId/revision，跨项目读取 | 是，预检权限和版本 |
| production_plan.get | 制作上下文固定，A | planId/revision，跨项目读取 | 是，预检权限和版本 |
| production_workflow.list | 制作上下文固定，A | mode/definitionId/revision/archived/after，目录是动态资源 | 仅明确版本模式，预检范围 |
| project_context.get | 普通路径动态选步，参数恒为空，A | 项目来自可信执行范围，内容实时 | 否，首版仅纯制作上下文 |
| canvas.list | 普通路径动态选步，参数恒为空，A | 项目来自可信执行范围，内容实时 | 否，首版仅纯制作上下文 |
| asset.list | 普通路径动态选步，参数恒为空，A | 项目来自可信执行范围，内容实时 | 否，首版仅纯制作上下文 |
| workflow.query | 普通路径动态，C | resource/id，可切换查询范围 | 否，需固定选择 |
| material.query | 普通路径动态，C | materialId，可改范围 | 否，需固定素材 |
| canvas_object.create_text | 普通路径动态，C | documentId/text/坐标/尺寸，写错文档或内容 | 否，需固定写入目标和内容 |
| canvas_object.update | 普通路径动态，C | documentId/objectId/text/几何，修改错对象 | 否，需固定对象和版本 |
| canvas_object.generate_image | 普通路径动态，C | documentId/name/prompt，写错目标和模型费用 | 否，需固定全部派发参数 |
| asset_specification.create | 普通路径动态，C | name/usage/visualStyle/engine/constraints，生成偏移和费用 | 否，需固定派发合同 |
| asset.create | 普通路径动态，C | materialId 与资产描述，错误来源及新增资产 | 否，需固定素材和写入 |
| asset_version.create | 普通路径动态，C | assetId/materialId/changeNote，错误版本分支 | 否，需固定资产与素材 |
| material_reference.create | 普通路径动态，C | assetId/versionId/materialId，错误绑定 | 否，需固定关联元组 |

当前没有可证明符合 B 类约束的动态写入。表按正式真实路径最保守分类，Mock 或首步固定不提升工具资格。门禁通过，纯制作上下文的版本读取可复用现有固定分支。服务端仅允许该子集、用既有 Registry 验证、绑定修订和快照。无需修改 NextStep 或重构 Runner。

代码证据：[确认事务](../../../../server/src/modules/agent-runtime/orchestrator.ts#L125)、[Runner 选择](../../../../server/src/modules/agent-runtime/runner.ts#L87)、[动态参数校验](../../../../server/src/modules/agent-runtime/next-step.ts#L12)、[工具权限](../../../../server/src/modules/agent-runtime/tool-registry.ts#L38)、[恢复边界](../../../../server/src/modules/agent-runtime/job-queue.ts#L35)。

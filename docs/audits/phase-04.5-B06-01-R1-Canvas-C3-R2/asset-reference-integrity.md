# 跨域引用完整性

- 活动画布引用必须指向同项目存在的对象、Asset、Version 或 Material。
- Task / Asset / AssetVersion 新建时验证活动来源属于当前项目；跨项目仍拒绝。
- 已存在 Task 的 source 与创建快照不可修改。对象被删后，只有相同且不可变的历史 source 可保留；不会把历史 ID 当成新活动引用。
- 已终结 TaskRun 中原有 `canvas_object` ArtifactRef 可以作为历史引用保留；新 Run 无法引用已删除对象。
- 删除对象时移除指向它的实时 `CanvasObject.references[].objectId`，避免悬空活动关系；不级联删除其它对象。
- Asset/AssetVersion 的来源稳定保留；AssetRepository 对既有资产/版本历史来源允许后续规范维护，但新的跨项目引用或篡改来源拒绝。
- AssetVersion 不可变；CanvasObject 删除不改变版本、收据、Material pin 或 Journal。
- Material cleanup 会检查 Canvas、Asset、Review、未终结 Journal 和 Task 快照；无法确认引用时保留素材。

自动化覆盖了项目隔离、历史来源不可篡改、临时素材被 Task 快照保护和对象删除后资产/版本保留。

# Shared Contract · v0.3

## 角色分工
- Vision Analyzer：自动识别 `asset_type`、画布、主体、风格、可见视角、部件或 UI 结构，输出 `observations`、`unknowns`、`assumptions`；不要把语言模型自报的置信度当成真实概率。
- Agent：根据用户意图路由 Skill、选择可用工具、对失败进行有限修复。
- Skill：描述输入识别、执行步骤、失败策略、输出和验收。
- Workflow/Runner：持久化状态、运行步骤、管理取消/重试、调用已有 Provider Adapter。
- Validator：确定性检查与视觉评审分离，记录证据。

## 默认交互
用户上传图片并说“做八方向 / 拆人物 / 拆 UI”，立即自动分析并执行；只有源图缺失、权限不足、方向基准冲突、模型能力缺失等阻断项才要求确认。用户可修改识别结果，但不是前置表单。

## 生命周期
`queued → analyzing → planning → processing → validating → (repairing → validating)* → passed | needs_review | blocked | failed | cancelled`。
`blocked` 表示缺少能力或凭据；`needs_review` 表示有产物但视觉质量未达确认条件。二者不可混淆。

## 输入/输出
- 输入：`source_asset_id` 或文件引用、`intent`、可选 `overrides`；从原图读取宽高、alpha、哈希，不由模型猜测。
- 输出：每次运行独立 `run_id`；`manifest.json`、产物、检查结果、失败问题、来源记录。原图不可覆盖；导出结果版本化。
- 所有坐标使用源图左上角为 (0,0)、x 向右、y 向下；锚点默认使用源画布像素坐标，必要时另给局部归一化坐标并注明。
- `source_sha256`、`tool_version`、`provider/model`、prompt/template 版本、耗时、调用次数与费用（若有）写入 provenance。
- 重试限额：单个失败单元默认最多 2 次；不能递归无限修复；已通过产物不覆盖，修复生成新 attempt。

## 八方向共享角色基准（Character Reference Specification 0.4）
- `character_reference.json` 保存源画布、非人形兼容的结构描述、比例、姿态、角色左右非对称、相机投影、身体 bounds、可见关节点及未知项。坐标以归一化源图表示；点的 `visibility` 为 `visible | occluded | unknown`，遮挡点坐标必须为 null。
- 根节点和接地点在目标方向画布中另存像素坐标；八张图使用同一画布、等比例标准化、固定根节点/接地线。禁止非等比拉伸。
- `views.json` 中每个方向记录归一化 bounds、锚点、关键点、模型检查、review 状态、attempt、来源方向与均匀缩放因子。方向次序是 front→front_right→right→back_right→back→back_left→left→front_left。
- `alignment_check.png` 是单独预览层，不能污染正式 PNG。`alignment_check.json` 和 `consistency_report.json` 记录程序硬校验、模型视觉意见、projection mode、初始容差、局部修复与未解决问题。
- 水平正交投影可比较关节点归一化高度；透视或有俯仰的相机使用相机投影信息进行判断。模型置信标记不代表校准概率。检测异常应按方向/部位局部修复，不能重生成通过的方向。
- Canvas 方向预览直接引用同一组 Asset Version 与角色基准；平铺、叠加、播放和 Runtime 切换不自动居中/缩放，也不改写角色锚点。

## 任务接口（逻辑契约，按仓库实际类型适配）
`analyzeAsset(source) -> AssetProfile`
`executeSkill({skill,source,profile,overrides}) -> RunManifest`
`validateRun(run) -> Checks`
`repairUnit({run,unit_id,issue_ids}) -> Attempt`
`exportRun(run) -> ArtifactBundle`

## 安全与工程
- 校验文件类型、像素尺寸、文件大小，限制并发、超时、重试和费用；对路径做安全拼接，避免目录穿越。
- 复用已有权限、存储、资产版本、任务收据和 Agent Trace；不新建平行资产库。
- 外部模型不可用时保留失败原因，禁止静默替换为虚构输出。
- 不把 AI 推断的隐藏图层/背面视为原始真实信息；用 `generated`/`reconstructed`/`extracted` 标记来源。
- 实际付费生成遵循项目已有额度和授权策略；不能为此阻塞零费用的工程实现与测试。

## V0.3 图层场景与 Worker
- `scene.json` 使用 `schemas.json#/$defs/scene`。坐标为原始画布像素；裁切图层的 bounds 对应贴图左上角，初始变换为零位移、单位缩放、零旋转；z_index 从底到顶递增且全局唯一，parent_id 仅表示逻辑组，不能重复叠加父级坐标。容器的世界坐标独立于内部坐标。旋转围绕 pivot_px（源画布坐标）。
- Mask 与对应图层 PNG 使用相同局部尺寸；背景使用全画布尺寸。保存可见 Mask、补全 Mask、源图和生成结果；可见区域尽可能保持原像素。合成器统一 Alpha 规则；不支持的混合模式标记降级。
- Worker 统一逻辑接口 submit/status/cancel/result，携带 run_id、step_id、attempt、能力版本及幂等键。服务端调度，私有资产授权传输；Worker 不直接写生产数据库。部署地址、设备、模型路径均配置化，Mac mini/远程 GPU 可替换。保留日志、超时、健康检查及失败重试。
- V0.2 `game-ui-layer-extraction` 作为路由兼容别名映射至新 Skill；旧 manifest 保留原版本，不原地修改历史记录。

## 人物拆分的能力适配

- Vision 根据实际输入动态建立部件、遮挡与锚点计划，支持人形、异形、机械和混合结构。部件名称、数量及比例由图像决定。
- 模型适配以分析、像素 Mask、遮挡补全和视觉评审为能力边界，优先调用 FORGE 已授权模型和图像工具。缺少补全时标记可见部分及缺口，保留源图坐标。
- 人物画布导入保留图层顺序、源图坐标和锚点，容器与图层独立编辑，局部修复用新版本记录。

## 拆分素材边缘

- 人物拆分和 UI 重建的前景图层在原图像素尺度下收缩 Alpha 1 px，再向内羽化。坐标、贴图尺寸及锚点沿用原布局。无内部像素的细小部件保留原 Alpha。
- 处理作用于最终图层贴图。分割和补全 Mask 保留检测与生成范围，背景重建继续使用原有的遮挡范围。

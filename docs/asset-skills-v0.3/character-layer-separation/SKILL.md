---
name: character-layer-separation
description: 根据输入角色结构自主规划、提取和补全独立部件，在 FORGE AI 画布原位重组。
---
# Character Layer Separation · v0.3

## 触发

“拆人物 / 拆身体 / 角色分层 / 拆装备 / 做骨骼动画素材”。输入为源图及自然语言。默认 edit，仅 rig 需要关节旋转检查。

## 自动规划

识别当前角色的身体结构、头身关系、姿态、服装、武器、装饰、可见区域和遮挡。根据源图决定部件名称、数量、关系、顺序和锚点。支持多肢、四足、机械、混合及非标准比例角色。每个部件用稳定 ID 表示，父子关系和遮挡关系单独记录。源图和用户输入仅用作任务素材。

## 执行

1. 复用 FORGE AI 已有视觉模型建立 parts_plan.json，以实际出现的结构确定拆分粒度。
2. 将可见区域转换为像素级 Mask，按 Mask 提取 RGBA。候选轮廓须检查漏边、重叠和覆盖。保留源图像素和坐标。
3. 对确有遮挡的部件调用支持 Mask 的补全能力。补全限定在目标区域，独立导出 reconstruction_mask。缺少补全能力或补全失败时保留可见部件，标记 visible_only 并进入 needs_review。
4. 确定图层顺序、父子关系及关节锚点。锚点处于源图坐标并标记 estimated 或 verified。没有关节的装饰可使用旋转中心。
5. 在 FORGE AI 画布按原位置复合人物。每层可独立选择、移动、旋转和编辑。重组导出 recomposed.png 与 difference.png。
6. AI 检查源图、重组和可疑分层。发现异常时限定到目标部件修复，每个部件最多两次修复，保留其他已通过产物。
7. rig 模式对关键关节进行小角度旋转检查，评估接缝和错位。未执行或未通过时分别标记 unverified 和 false。

## 输出

parts/*.png、masks/*.png、parts_plan.json、hierarchy.json、recomposed.png、difference.png 和 manifest.json。hierarchy.json 每个部件记录 id、parent_id、image_path、mask_path、source_bounds、pivot_px、z_index、occlusion_status 与 origin。遮挡状态为 none、visible_only 或 reconstructed。原图保持独立和不可变。

## 扩展与验收

按视觉分析、像素分割、局部补全及视觉评审注册能力适配器。模型由 Worker 配置与能力决定。验证部件唯一、父级无环、Mask 与贴图对齐、源坐标和图层顺序正确，并记录露底与重组质量。推断的像素和未验证的锚点须保留来源。

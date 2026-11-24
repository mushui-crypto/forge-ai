# Codex · FORGE AI Asset Skills V0.3 实施指示词
直接开发、自测、修复并交付。读取三个 SKILL.md、shared/contract.md、schemas.json、evaluation.md。复用现有 Agent、Workflow、Provider、Canvas、AssetVersion 与任务系统，不另建平行平台。

## 实施顺序
1. 接入共享 Asset Analyzer、任务路由、契约校验、版本化产物、Worker adapter；旧 UI Skill ID 保留兼容别名。自动识别输入，不要求用户填写参数。
2. 人物拆分：复用 FORGE AI Vision、图像处理和可用补全能力，按输入动态识别角色结构与遮挡，规划、提取、补全、排序、恢复坐标并识别锚点。原位导入画布供独立编辑，局部修复异常部件。Worker 可部署于 Mac mini 或远程 GPU。
3. 八方向：在现有 Worker/Provider/Asset 输出上实现角色分析、共享 Character Reference Specification、逐方向生成、比例/关键点检测、异常方向局部修复及标准化导出。每个方向最多局部修复两次；每轮复检后只重生成仍不合格的方向。方向基准不可仅写在提示词中，须进入结构化产物并由程序校验。
4. UI 重建：实现背景自动识别、前景分割、遮挡分析、自动补全、scene.json、原位容器及图层编辑。背景补全为默认必做；不能用原截图充当背景。支持图层移动、缩放、旋转、隐藏、锁定、删除、排序、局部 AI 修复、恢复布局、撤销、刷新恢复及 PSD/PNG/JSON 导出。
5. 在现有资产或画布入口提供三个操作，Agent 亦可调用；用户只上传图片并提出需求。展示真实任务进度、预览、失败项与重试。
6. 八方向 Canvas 预览需接入现有画布对象与资产版本：4×2 / 8×1 平铺、共享辅助线及关键点、两方向锚点叠加、1–12 FPS 连续切换、WASD/方向键 Runtime 朝向预览。辅助标记不得写进正式方向 PNG；无自动居中、自动缩放、补帧或转场。

## 测试
- 单元：schema、方向、关键点可见性、投影容差、坐标/锚点、最多两轮方向局部重试与已通过方向保留、层级、遮挡 Mask、幂等、权限、原图不可变、取消、失败传播。
- 集成：Agent→真实工具 adapter→校验→资产化；fixture 与真实模型结果分开记录。
- 八方向首个真实回归样本使用用户提供的橙色装甲机器人四视角图，从其中提取干净正面参考并以其余可见视角核对颜色/左右非对称；不再使用三足机器人作为 Skill 01 回归样本。另用 fixture 检查特殊结构兼容性。
- 从零准备游戏 UI 测试素材；测试 UI 至少包含 HUD、文字、面板及被遮挡背景。移动/隐藏各层检查露底；刷新恢复；PSD 回读核对坐标。测试人物原位重组及部件映射，若导出 PSD 则验证回读；八方向核对身份、朝向、关键点、预览连续切换及锚点稳定。
- 真实模型按现有额度授权执行；依赖不可用时继续完成其余工程，不用 Mock 冒充成功。

## 交付
提交实现代码、测试命令及结果、真实输出样本、费用与耗时（可得时）、三个 Skill 的 implemented/partial/blocked 状态、部署命令及 Worker 配置说明。只有不可逆操作或超出现有付费授权时单独确认；不需要先提交审查报告或逐阶段等待批准。

## Skill 01 V0.3 最终收尾记录

本轮已实现的新增内容：

- Character Reference Specification 升至 schema 0.5；输入相机与 AI 选定的目标相机分开保存。水平正交共享关键点高度从首轮方向共同建立并固化；其他投影要求逐方向投影复核，不因输入相机未知跳过一致性检测。
- Canvas 预览改用目标相机规范绘制辅助线，支持按方向提交局部修正要求、查看候选前后图及历史、查看实际调用与耗时，并显式采用候选。
- 方向重生成复用现有 Agent → Server Tool Registry → Asset Worker → Provider 流程。候选成为非当前 AssetVersion，归档中的其余七张 PNG 字节不变；采用后只更新指定 Canvas 子图层与现有 AssetVersion 当前引用，不执行数据库迁移。
- Worker 输出分开记录实际图像调用次数、Provider 返回的图像 tokens、Vision 调用数及 Provider 实际费用状态；费用不可得时为 `unknown`，Vision tokens 不可得时为 `null`。

最终报告：[`skill01-final-acceptance.md`](./skill01-final-acceptance.md)。报告按代码回归、归档资产检查、线上浏览器验收和部署状态区分证据。线上未部署的代码不可据此标为已完成线上验收。全项验收通过后，再从干净基线提交仅包含 Asset Skills 的独立 PR；不得带入工作区其他项目的改动。


## 当前研发状态

Skill 01 已完成本地 0.5 真实生成，Canvas 交互验收通过。侧向角度和后向站姿仍处于待审，质量门槛见 [验收记录](./skill01-final-acceptance.md)。全量测试库冲突、Schema 版本校验、Bundle 体积及账单统计各自记录为独立技术债务。

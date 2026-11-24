# FORGE AI Asset Skills V0.3
FORGE AI Asset Skills v0.3 的共享契约、Skill 定义、Worker 实现和验收记录。Worker 部署与各能力状态见 `DEPLOYMENT.md`；Skill 01 最终验收与限制见 `skill01-final-acceptance.md`。
- character-multiview：在现有生成 Worker 上加入 Character Reference Specification v0.5、输入/目标相机分离、关键点/投影检测、异常方向自动修复、指定方向候选版本和 Canvas 八方向 Runtime 预览。
- character-layer-separation：按输入动态规划、提取与补全，并在画布原位重组。
- game-ui-layer-reconstruction：自动识别、分割、补全、原位重建与图层编辑。
- shared：统一契约、JSON Schema、评测；examples：请求、manifest、scene 示例。`CODEX_TASK.md` 保留实施范围和最终验收检查表。
Mac mini 优先 Worker，MBP 开发，远程 GPU 可替换。旧 UI Skill 名称仅作兼容别名。

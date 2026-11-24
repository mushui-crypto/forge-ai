# Skill 01 v0.3 最终验收记录

日期：2026-11-24
范围：八方向生成、结构一致性、方向级候选修复、Canvas 预览及 Runtime 验收。

## 结论

真实 0.5 机器人生成已完成，八张透明图、固定画布、归一化高度和根锚点通过。两侧视角仍可见胸甲正面和面罩的过多细节，背面与左后方向的站姿偏窄，有俯仰目标相机的投影复核置信度低，成品保持 `needs_review`。代码检查和本地交互验收见下文。发布以实际生成质量为门槛。

## 本轮实现

- 输入相机评估与生成目标相机分开保存。输入相机未知时仍建立目标投影规范，并按其投影方式检查关键点；水平正交目标从共享方向基准固化关键点高度。
- 指定方向重生成沿用角色基准、源资产版本和其余方向参考；只替换选中方向，生成非当前候选 AssetVersion，并保留原版本和调用记录。
- 用户采用候选后才更新资产当前版本及对应 Canvas 子图层；其余七个画布方向不改。
- 预览支持历史/候选查看、前后比较、方向级修复说明和显式采用；继续使用现有 Output 版本、资产与 Canvas 数据模型，无数据库迁移。
- 执行记录保存图像/视觉调用数、可获得的图像 tokens、耗时及实际 Provider 费用字段。Provider 未提供费用时记为未知，不做价格推算。

## 机器人样本记录

使用同一张橙色装甲机器人参考图，未使用三组机器人。归档文件位于开发机临时目录，不纳入仓库：

- [八方向联系表](/tmp/forge-v03-live/armored-robot-v05-final/unpacked/contact_sheet.png)
- [对齐检测图](/tmp/forge-v03-live/armored-robot-v05-final/unpacked/alignment_check.png)
- [完整资产包](/tmp/forge-v03-live/armored-robot-v05-final/assets.zip)

历史归档 `df8e2653-da04-4fb2-bf93-3c6b16b320e4` 使用 gpt-image-2.6，含 8 张唯一 500×500 RGBA 方向图、4×2 联系表、检测图和结构化报告。总计 12 次图像调用、约 609.7 秒、117,923 图像 tokens；实际扣费未知。4 个方向经历第二次生成。归一化后主体高度跨度为 0%，接地点投影集中在 x=0.498–0.500、y=0.936–0.937。生成前最大原始尺度漂移为 3.43%，保留为警告。

该归档的 Manifest 为 schema 0.3、角色基准为 0.4，且输入相机未知。它可以证明已有机器人资产生成和归一化结果，不作为本轮 0.5 独立目标相机/共享关键点检测的真实 Provider 证据。0.5 相机语义和方向修复逻辑由本地确定性回归覆盖。

## 0.5 真实机器人回归

本次在本地运行现有 Asset Worker，通过 TokenBox 的 gpt-image-2.6 生成八图，gpt-6.1-sol 分析源图。Worker 运行编号为 `364a208c-bddd-4abf-9625-1d88eac13b4d`，耗时 373.3 秒，图像调用 8 次，图像 tokens 81,349，实际扣费未知。样本保存于开发机，图片与归档不入库。

- [八方向总览](/tmp/forge-skill01-local-20261124-v05-run-571e5ebd/contact_sheet.png)
- [0.5 关键点检测图](/tmp/forge-skill01-local-20261124-v05-run-571e5ebd/reviewed-alignment.png)
- [带复核坐标的资产包](/tmp/forge-skill01-local-20261124-v05-run-571e5ebd/reviewed-assets.zip)
- [复核清单](/tmp/forge-skill01-local-20261124-v05-run-571e5ebd/reviewed-manifest.json)

源图被判断为约 10° 倾斜正交，置信度中。模型为八个方向选择统一的 15° 倾斜正交目标。八个 PNG 统一为 500×500 RGBA，根锚点 (250,469)。原始高度最大偏差 4.18%，归一化后高度与接地点漂移均为 0%。

原 Worker 的八方向复核无可用结构化结果。将单点输出改为紧凑坐标对后，用同一批 PNG 重新分析并生成独立检测层，正式 PNG 保持原样。一次简短诊断给出 1%–2% 的中高置信估计，按完整共享基准复核时给出 3%–12% 的低置信估计，并报告方向偏浅和站姿变化。两次视觉估计冲突，因此保留待审。头顶和脚底位置稳定，正面与斜视之间肩、胸、骨盆与手腕标记存在差异，两侧与背面有遮挡，膝点变化包含角度和姿态因素。连播可见左右侧仍偏三分之四、后向帧腿部偏窄。红绿肩甲在正背视角的换边符合角色转向。

## 本地 Canvas 验收

使用已有本地 FORGE API、PostgreSQL 和对象存储。开发库原停在迁移 034，上传接口因缺少现有 036 迁移中的字段返回 503。运行仓库迁移后参考 PNG 上传成功。为复用同一批图片，经 Server Tool Registry 将 Worker 归档写入本地测试项目，由浏览器打开画布验收。

| 检查项 | 本次结果 |
| --- | --- |
| 4×2 / 8×1、刷新重开 | 通过。画布保留八个方向子图层，可重新打开 0.5 预览 |
| 关键点、辅助线与坐标 | 关键点可开关。倾斜正交用投影复核，显示独立地面和根锚点。已修复辅助线和关键点均关闭时坐标开关不生效 |
| 叠加 | 通过。可切换参考方向并调整透明度 |
| 连续播放、暂停、逐帧、FPS | 通过。固定位置实际切换原始方向帧，速度可调 |
| Runtime 键盘 | 通过。控制器八个朝向均通过，方向键触发左右侧朝向 |
| 指定方向重生成 | 通过。从 Canvas 提交右侧 90° 任务，经 Agent、Worker 和真实图像 Provider 生成候选 |
| 版本采用与修复历史 | 通过。浏览器显示原图和候选，显式采用后刷新仍保留当前版本。Canvas 其余七个方向仍引用原素材，两个归档也只有右侧 PNG 的字节不同 |
| 下载与文件完整性 | 浏览器下载右侧透明 PNG 和完整 ZIP，SHA-256 与存储记录对应文件一致。正式图像与检测图分别保存 |

右侧候选编号 `f6cbd2ea-13e7-409c-8ca2-ba18baddf622`。Worker 耗时 126.5 秒，图像调用 1 次、12,954 图像 tokens，视觉复核 1 次，实际扣费未知。胸前三角标志被正确遮挡，侧脸和靴底位置更接近目标。模型给出中置信度的 3.0% 估计残差，仍超过 2.0% 容差。专项回归现已覆盖方向候选超限保持待审。该次真实候选保留了发布时的原始记录，旧 Worker 的候选方向明细误记为通过，但整包及 Canvas 始终显示待审。

- [右侧原图](/tmp/forge-skill01-local-20261124-v05-run-571e5ebd/right-before.png)
- [右侧修复候选](/tmp/forge-skill01-local-20261124-v05-run-571e5ebd/right-candidate.png)
- [浏览器下载的候选资产包](/Users/dq/Downloads/right-candidate-assets.zip)

## 本地验证

| 命令 | 结果 |
| --- | --- |
| `node --experimental-strip-types --test scripts/asset-skills-v03.test.mjs` | 10/10 通过 |
| `npm run typecheck` | 通过 |
| `npm run lint` | 通过 |
| `git diff --check` | 通过 |
| `scripts/p085-d-asset-api.test.mjs` | 通过；使用一次性隔离 PostgreSQL 数据库和本地 RustFS，验证 AssetVersion 候选采用、资产当前版本及指定 Canvas 方向引用更新，临时数据库已清理 |
| Schema 结构及示例 | 通过本地 Ajv 6 Draft-7 兼容转换校验；schemas.json 的 JSON 解析及 request、manifest、scene 三个示例均通过 |
| `npm test` | 未完成；约 8 分钟后中止。多项旧 PostgreSQL/Workflow 用例失败，报错包含 `relation "production_batches" already exists`；该套件并行复用 `forge_ai_test`，无法作为有效的全库通过结果 |
| `npm run build` | 通过；Vite 提示 `ServerModeWorkspace` chunk 847.22 kB，超过 500 kB 提示阈值 |

专项测试覆盖相机字段分离、投影感知关键点、遮挡/低置信度、异常方向局部修复、通过方向不变、输出契约和边缘处理。一次最初使用共享 `forge_ai_test` 的 Asset API 测试遇到迁移冲突；之后改用全新临时数据库，候选版本采用的 API 集成测试通过，且临时数据库已删除。由于本仓库现有 Ajv 为 6.x，Schema 校验采用 Draft-7 兼容转换，未执行原生 Draft 2020-12 metaschema 校验。候选采用已在本地浏览器实测。

## 发布状态与技术债务

当前真实生成仍有方向与站姿偏差，样本验收保持 needs_review。实现已由 PR #51 合并到 main（提交 2eb1bcba5fcb58118d7de8fcb86a340d942c86d1），GitHub CI 通过。线上发布尚未完成：当前生产首页仍引用旧前端资源，仓库没有部署工作流/Environment/Deployment 记录；生产主机与 Asset Worker 的发布入口待确认。

| 独立技术债务 | 证据 |
| --- | --- |
| 全量测试库冲突 | 并行用例复用 PostgreSQL 测试库，旧迁移报关系已存在。单库隔离的 Asset API 专项通过 |
| Schema 校验升级 | 现有 Ajv 6 已校验兼容转换后的示例。原生 Draft 2020-12 工具升级待处理 |
| Bundle 体积 | 生产构建通过，Vite 报体积提示。ServerModeWorkspace 约 847 kB |
| Provider 账单统计 | 运行归档保留图像 tokens 和耗时，账单金额字段为 unknown |

# Asset Skill Worker 部署

## 当前交付

| Skill | 状态 | 已接入 |
| --- | --- | --- |
| character-multiview | partial | AI Chat 菜单、Agent 工具、分离输入/目标相机、共享目标相机结构基准、关键点偏差检测、最多两次自动局部修复、指定方向候选版本、前后预览/历史/显式采用、平铺/叠加/Runtime |
| character-layer-separation | partial | AI Chat 菜单、独立 CLI、Worker、Agent 工具、标准资产包、画布图层组发布 |
| game-ui-layer-reconstruction | partial | AI Chat 菜单、Vision 分割计划、背景局部重建、PNG 图层、scene.json、栅格分层 PSD、画布组发布 |

## FORGE AI 使用入口

1. 在项目资源库将一张已保存的 PNG、JPEG 或 WebP 资产放到目标画布，并选中该图层。
2. 打开画布右侧 Game Director AI Chat，点输入框左下的星光菜单，选择「角色八方向」「人物图层拆分」或「游戏界面重建」。菜单使用共享 DropdownMenu 与 Button 组件。
3. FORGE AI 将选中的项目资产 ID、版本和当前画布 ID 带入现有 Agent 对话。AI 自动识别输入并选择对应 Asset Skill，不要求填写分割模板或模型参数。
4. 等待 Agent 完成。结果会保存为项目资产；可拆分图层会加入当前画布，使用已有图层面板选择、移动和旋转。

八方向输出以 4 × 2 联系表放入画布，八个视角分别成为图层；人物拆分与 UI 重建保持源图层坐标、遮挡次序和锚点元数据。分割类图层在边缘内缩 1 px 后向内羽化。

人物路径使用现有 TokenBox Vision 生成语义轮廓与锚点，使用 Sharp 从原图逐像素提取 RGBA。当前默认使用模型轮廓栅格化与遮挡扣除，轮廓对复杂边缘的精度需要视觉复核。支持一个可注入的掩码补全接口，默认 Worker 未配置补全模型。遮挡区域保留可见像素与缺口，任务标记 needs_review。关节锚点标记 estimated，画布旋转沿用现有行为。AI Chat 与 Agent 工具入口已经接通；Workflow 专用节点尚未接入。

八方向使用独立参考图编辑，保留每个方向的模型调用收据和提示词。纯色背景去除可能影响同色服装与效果，方向和身份一致性仍需核对。

UI 重建使用 Vision 多边形近似可见轮廓，Image 2.6 对打标记的区域生成背景，再由本地合成器仅写入扩张后的遮挡 Mask。输出按原坐标放置的复合层，窗口内容、文字和阴影随所属复合层移动。PSD 导出为栅格图层。独立文字图层、局部画布修复、Workflow 执行和浏览器端到端验收仍待完成。

## 启动

使用 Node.js 24。在 Worker 的私有环境配置现有的 FORGE_AI_ENABLED、TOKENBOX_BASE_URL、TOKENBOX_LLM_API_KEY、TOKENBOX_LLM_MODEL_ID，所选模型须支持图像输入。八方向和 UI 重建另需 TOKENBOX_IMAGE_API_KEY 与 TOKENBOX_IMAGE_MODEL_ID，使用已支持参考图编辑的模型。生成至少 24 字符的 FORGE_ASSET_WORKER_TOKEN，并在 Worker 与 FORGE API 服务进程中配置同一值。TokenBox 凭据只配置在负责调用模型的服务器。

```sh
npm run dev
```

开发模式会分别启动 API、Vite 和本机 Asset Skill Worker。留空 FORGE_ASSET_WORKER_URL 时，Worker 默认监听 127.0.0.1:4318；开发启动器在 API 与 Worker 之间生成一次性随机 Token，不写入浏览器或 Vite 环境。可用 FORGE_ASSET_WORKER_PORT 修改端口。单独启动 Worker 时使用 `npm run asset-worker`，并在 API 和 Worker 的私有环境配置相同的 FORGE_ASSET_WORKER_TOKEN。

Mac mini 可使用独立进程管理器运行 Worker。跨机器部署时，在 Worker 本机以 HTTPS 反向代理转发根路径，FORGE_ASSET_WORKER_URL 填该私有 HTTPS 地址。密钥只放在负责调用模型的服务器环境。当前 Worker 进程限制单任务并发，已结束任务在内存中保留 30 分钟，重启会清除 Worker 侧结果。FORGE 在资产发布后沿用现有私有对象存储。

Skill 01 默认验收阈值为角色高度 0.01、脚点 0.005、根节点画布宽度 0.01、核心关节 0.02、次要关键点 0.03、头顶投影 0.005、生成前高度漂移 0.01。可在 Worker 私有环境按需覆写 `FORGE_ASSET_CHARACTER_HEIGHT_TOLERANCE`、`FORGE_ASSET_GROUND_ANCHOR_TOLERANCE`、`FORGE_ASSET_ROOT_NODE_TOLERANCE`、`FORGE_ASSET_CORE_JOINT_TOLERANCE`、`FORGE_ASSET_SECONDARY_LANDMARK_TOLERANCE`、`FORGE_ASSET_EXTREME_LANDMARK_TOLERANCE`、`FORGE_ASSET_CAMERA_SCALE_TOLERANCE`；超出 `(0, 0.25]` 的值回退默认值。每次运行把实际阈值写入检测报告与 Canvas 预览数据。

## 调用

Worker 健康检查需要 Authorization Bearer。FORGE API 或 CLI 环境配置 FORGE_ASSET_WORKER_URL；同机可用 http://127.0.0.1:4318。

```sh
node --experimental-strip-types scripts/asset-skill.mjs character-layer-separation ./character.png ./layers '拆人物'
node --experimental-strip-types scripts/asset-skill.mjs character-multiview ./character.png ./views '做八方向'
node --experimental-strip-types scripts/asset-skill.mjs game-ui-layer-reconstruction ./screenshot.png ./ui-layers '拆游戏界面'
```

CLI 接受 PNG、JPEG、WebP，输出 preview.png、assets.zip 和 manifest.json。借助原有 Agent Server Tool Registry，以 asset_skill.execute 传入 skill、source_asset_id 和 intent。人物拆分和 UI 重建可传 canvas_id，将图层按源相对坐标发布为现有画布组，画布组放在现有内容右侧。锚点保存在图层元数据与 hierarchy.json。源资产按项目权限读取，输出创建为新资产，归档附加到新 AssetVersion。CLI 使用本地文件作为输入，无需先创建项目资产。

八方向画布预览支持 4×2 / 8×1、方向放大、目标相机辅助线与锚点切换、叠加对比、逐帧播放、键盘/控制器 Runtime 切换和检测详情。可选中单个方向提交局部修正要求；Worker 从已存储的角色基准与指定 AssetVersion 读取归档，仅生成该方向并将结果追加为非当前候选版本。候选携带方向 PNG、归档、检测状态、调用次数、token 与耗时；采用动作更新所选 Canvas 子图层及资产当前版本，其他 7 个 Canvas 层不改。版本材料沿用现有 AssetVersion 和 Canvas 结构，无数据库迁移。

## 验证

```sh
node --experimental-strip-types --test scripts/asset-skills-v03.test.mjs
npm run typecheck
npm run lint
npm run build
```

当前八方向回归样本使用用户提供的橙色装甲机器人参考图。八方向自动化测试使用确定性视觉响应验证 Character Reference Specification、方向一致性检测、低置信度/遮挡处理、异常方向局部修复、画布归一化和输出归档。真实视觉运行单独记录输入、状态与耗时；辅助线只存在于检测产物，不写入正式角色图。

### 真实运行记录

历史运行记录：2026-11-24 曾在 Apple Silicon 开发机用另一张合成图验证人物拆分 CLI → HTTP Worker → Provider 链路；该图不再作为本轮八方向回归样本。账单金额未取得。

同日以 gpt-image-2.6 生成原创机器人和游戏 HUD 源图。UI 重建首轮发现边框残留，修复 Mask 扩张后用同一源图重跑。第二轮 Worker 耗时 74.6 秒，交付 1024 × 1024 背景、HUD、地图和库存面板。其后对真实背景应用 Mask 内羽化及 PSD 层序修正。移动 HUD 的合成检查中，243,369 个 Mask 内像素位置无透明洞，Mask 外无像素变化。独立 PSD 解析回读验证 4 层坐标和顺序，重组 RGB 各通道最大差异为 1。局部天空纹理仍有轻微过渡，结果为 needs_review。第二轮含 Image 2.6 调用 1 次和 Vision 调用 2 次，合计 11,963 tokens，未计入首轮和源图费用。

2026-11-24 使用用户提供的橙色装甲机器人正面参考裁图（500 × 590）完成两轮真实回归。首轮 12 次 gpt-image-2.6 调用、439.7 秒，检测到背面肩甲颜色投影错误并保留 `needs_review`。按共享契约为仍异常方向增加第二次局部修复后重跑：run `df8e2653-da04-4fb2-bf93-3c6b16b320e4`，12 次图像调用、610 秒、图像 usage 合计 117,923 tokens；账单金额未知。最终归档通过 `validateViews`，包含 8 张唯一 500 × 500 RGBA PNG、4 × 2 联系表、独立关键点检测图和结构化检测报告。复检发现的背右、背左朝向/装备错误已局部修复；4 个方向重生成，其他方向保持不变，未解决方向为 0。统一锚点均为 (250,469)，等比例标准化后方向高度差 0%；生成前原始尺度漂移最高 3.43%，保留为警告。该历史归档为 Character Reference 0.4，输入相机未知且没有独立目标相机/共享目标关键点数据，不作为新版相机检测通过证据。当前 0.5 新实现的相机评估与候选修复已用确定性回归验证；浏览器真实 FORGE 端到端验收另记于 [Skill 01 验收报告](./skill01-final-acceptance.md)。

新执行记录在 `manifest.json` 中分别记录图像调用数、可获取的图像 tokens、Vision 调用数及实际 Provider 费用状态。费用字段不使用 token 价格估算，Provider 未返回金额时记为 unknown；Vision tokens 目前由 Provider adapter 不提供时记为 null。


2026-11-24 本地 Worker 完成一轮 Character Reference 0.5 真实生成。八张正式 PNG 的尺寸、透明度和统一锚点通过。局部朝向和后向站姿仍待处理，当前样本为 `needs_review`。浏览器交互、修复任务及发布状态见 [Skill 01 验收报告](./skill01-final-acceptance.md)。

## PR 与线上发布状态（2026-11-24）

三个 Skill 与 Canvas AI Chat 下拉入口已在 PR #51 合并到 `main`，合并提交 `2eb1bcba5fcb58118d7de8fcb86a340d942c86d1`。部署记录 PR #52 也已合并，提交 `d46016c841996e010c5fda6b2defbbdb0ecb6012`。PR #51 的 GitHub CI 类型检查、Lint 和生产构建均通过；Asset Skills 专项测试 10/10 通过。

已发布镜像 `forge-ai:d46016c-media`，应用镜像标签对应 `d46016c841996e010c5fda6b2defbbdb0ecb6012`。Asset Skill Worker 与 API 在同一容器运行：启动器先用私有 Bearer Token 检查 Worker 配置及三个 Skill，再启动 API。`FORGE_ASSET_WORKER_TOKEN` 保存在服务器私有环境文件中；模型凭据没有进入前端产物。

部署后检查通过：公开 `/api/v1/health` 返回 `status: ok`，`/api/v1/system/info` 可访问；容器内鉴权 Worker 健康检查返回 `configured: true` 和三个 Skill ID；发布脚本验证了主画布、角色预览相关 JavaScript/CSS 的线上文件哈希与镜像内文件一致。部署沿用既有数据库与媒体服务，没有数据库结构迁移。

本次仅验证了服务配置、启动和静态资源发布，没有从线上 AI Chat 发起模型生成调用，因此尚未验收线上生成结果、耗时或费用。生成样本仍应按前述 `needs_review` 与质量边界进行人工复核；模型密钥只写入服务端/Worker 的私有环境。

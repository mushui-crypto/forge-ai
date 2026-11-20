# FORGE AI 游戏工具架构审查与接入提案

状态 **待确认** · 2026-11-20 · 审查基线 `6975196` 及当时工作区

首个验证目标是让 Game Agent 从项目内一个固定版本的图片素材生成可追溯的标准 PNG。建议首批只批准 `image.normalize`，沿用已锁定的 Sharp/libvips 和 Workflow 媒体发布链。第二个工具候选是 `sprite.atlas.pack`，以引擎导入和 PNG + JSON 配套交付为前置。去背景有明确生产价值，需独立核对模型权重许可并测量质量与资源占用。

## 1. 当前 Tool Architecture

| 边界 | 工作区现状 | 接入影响 |
| --- | --- | --- |
| Local Agent | 五项 P08 内置工具。`asset_specification.create` 保存规格，Local 有独立执行和存储。 | 保留冻结的 P08 ID、校验和历史记录。新媒体能力从 Server Mode 验证。 [Local Registry](../../src/services/agent/tool-registry.ts#L13) · [ADR-002](phase-08.5/ADR-002-SERVER-AGENT-TOOL-EXTENSIONS.md#L11) |
| Server Agent | Registry v1 暴露 15 个受限 ID，计划工具有 JSON Schema 和服务端手写校验。Agent 以 `agent.read` 或 `agent.execute` 为基础授权，部分工具追加领域权限。`execute` 返回 `unknown`，计划协议版本与运行库版本未独立建模。 | 复用计划、确认、身份、作用域和 Invocation。新增 ID 需同步规划与校验投影。补参数语义、输出校验、每工具预算、版本和可用性。 [Server Tool Contract](../../server/src/modules/agent-runtime/server-tool-contract.ts#L4) · [Server Tool Registry](../../server/src/modules/agent-runtime/tool-registry.ts#L15) |
| Agent 执行 | Job 持久化租约、控制及未决状态。Runner 为图像生成走专用 Provider 路径，通用 Registry `execute` 在提交事务内调用且未接收 `AbortSignal`。 | 新 Native/CLI 处理用事务外的 Workflow Worker。恢复读取原操作结果及租约，避免重算、重复扣费或迟到发布。 [Runner](../../server/src/modules/agent-runtime/runner.ts#L98) · [事务调用](../../server/src/modules/agent-runtime/runner.ts#L184) · [Agent Job Queue](../../server/src/modules/agent-runtime/job-queue.ts#L36) |
| Model Gateway | Server 组合入口配置 TokenBox text/image 和各自启用条件。模型调用已有专用模型用量、超时、重试与派发限制。 | 保留模型访问边界。图像标准化只消耗本地计算和项目存储配额。 [Server 组合入口](../../server/src/index.ts#L66) · [TokenBox Adapter](../../server/src/modules/agent-runtime/tokenbox-adapter.ts) |
| Workflow | 节点 manifest 与执行器按 schema、catalog 和 adapter 版本精确匹配。Scheduler 支持取消、租约 fencing、持久化 Attempt、媒体暂存与恢复。`NodeExecutionContext` 有取消信号。当前执行器二进制产物合同限 PNG/JPEG，部分图片输入解析按 AI 节点与端口绑定。 | 用窄适配将能力投影为带类型端口。为新节点显式接通已校验图片输入。保留生成节点、Canvas 输出和多参考图的限制。 [Node Manifest](../../src/infrastructure/repository/workflow-node-registry.ts#L5) · [Executor](../../server/src/modules/workflow-runtime/executor.ts#L25) · [Scheduler](../../server/src/modules/workflow-runtime/scheduler.ts#L152) · [Output Staging](../../server/src/modules/workflow-runtime/output-staging.ts#L14) |
| Asset 和存储 | 项目内私有对象与 PostgreSQL 元数据。AssetVersion 持有一个主 Material 的固定快照。已发布 Workflow Output 可显式 Promotion，经回执去重。媒体发布校验对象 digest 和解码结果。 | 首期保留原 AssetVersion 契约。多文件与新媒体类型分别验证。 [AssetVersion](../../src/infrastructure/repository/domain.ts#L4) · [StorageService](../../server/src/modules/storage/service.ts#L141) · [Promotion](../../server/src/modules/workflow-runtime/promotion.ts#L31) |
| 已有游戏工程入口 | 审查时工作区已有 Game Engine Starter 草稿。服务端组装 allowlist 内的模板文件为 ZIP。 | Starter 可作为未来引擎导入验收背景。处理能力仍需独立注册与验收。 [Starter](../../server/src/modules/game-engines/starter.ts#L7) |

Phase 09 的 Image Promotion 隔离工程验收已完成，合格 Linux 环境可做本地联调，L2 目标生产部署仍待核对与发布授权。P0-03B 曾验证真实生成与显式保存链路。新媒体工具需要自己的资源和恢复证据，继续遵守现有发布边界。 [Phase 09 现行状态](phase-09/README.md#2026-11-17image-promotion-当前状态) · [P0-03B 验收](phase-09/p0-03b-real-image-generation-acceptance.md) · [L2 部署核对](phase-09/p0-02d-l2-acceptance/08-production-deployment-checklist.md)

## 2. Tool Registry 建设方案

在 Server Tool Registry 的既有治理下，一项新能力只维护一份静态、代码审查过的描述与实现绑定。从同一描述派生 Agent 选项、服务端校验和 Workflow NodeManifest。既有短事务工具和 Workflow Registry 保留宿主职责，两者通过显式绑定共享能力描述。目录状态由部署、隔离、许可和项目权限共同决定，Agent 只看本项目可用版本。初期使用随发布部署的 allowlist。

| 元数据 | 建议字段与约束 |
| --- | --- |
| 发现与能力描述 | `toolId`、`toolVersion`、用途、适用输入、输出语义、限制、状态 `experimental/active/deprecated/disabled`。Agent 获取精简描述与 Schema。 |
| 输入输出及参数校验 | 固定 `inputSchema` / `outputSchema`、Schema digest、未知字段拒绝、大小与形状上限。宿主做项目范围、素材实际格式、单位、枚举和组合约束。Worker 返回值按 Schema 与实际字节复核。 |
| 权限和执行 | 允许的领域动作、读取及写入范围、是否允许外部传输、确认策略、`executorId` / `adapterVersion`、隔离配置。主体与项目上下文由宿主注入。 |
| 成本、超时和取消 | 成本估算和观测类别、配额与并发权重、排队／运行时限、取消模式、幂等与重试策略。按目标部署测量后配置默认值。 |
| 结果与来源 | 定义端口、内容类型、保留类别和发布策略。持久化运行 ID、asset/material 固定引用、输入输出 digest、参数 digest、工具/适配器/构建版本、必要的权重与许可标识。 |
| 错误与运维 | 稳定错误码和是否可安全重试、公开描述、关联 ID，外加受控排障事件。按项目/版本停用，旧记录依旧可读。 |

`serverToolSchemaVersion` 描述计划协议，`toolVersion` 描述工具输入输出语义，`adapterVersion`/镜像 digest 锁定实现。旧 v1 计划按原路径读取与执行。新增工具采用版本化扩展，在计划确认与 Workflow 编译时固定版本、Schema digest、参数和输入引用。历史详情展示当时版本，重试解析原版本，停用或版本缺失时返回 `TOOL_UNAVAILABLE`。用户显式重新选择新版时生成新 Run。扩展需要按 ADR-002 评审，优先在既有版本化 payload 或 receipt 中增量记录。 [ADR-002](phase-08.5/ADR-002-SERVER-AGENT-TOOL-EXTENSIONS.md) · [Workflow 版本绑定](../../server/src/modules/workflow-runtime/executor.ts#L49)

## 3. 游戏生产能力地图与优先级

优先级按生产复用价值、与现有 Asset/Workflow 的适配、可重复验收、额外运行栈和维护负担判断。P0 为建议首个试点，P1 为通过前置条件后优先扩展，P2 为明确目标格式后验证，P3 为探索。任何许可不清、无可验证的非交互入口、隔离不可用或产物无法持久化的候选，保持关闭。

| 能力 | 优先级 | 可交付物及候选 |
| --- | --- | --- |
| Asset Normalization / Texture Processing | P0 标准 PNG，P2 GPU 纹理 | 静态 PNG/JPEG 输入统一色域、方向、像素边界与透明度，输出 PNG 与元数据。Sharp。压缩纹理待目标引擎格式确定。 |
| Image Layering | P1 | 固定位置、顺序与 blend 模式的合成 PNG，保留输入版本和参数。Sharp `composite`。可编辑分层文件单独定规格。 |
| Background Removal / Image Segmentation | P1 背景，P3 通用分割 | 透明 PNG，后续需要时独立输出 mask。rembg 做前景与背景分离。多对象、交互式语义分割另做数据和质量评估。 |
| Image Upscaling | P2 | 像素素材先验收 nearest-neighbour 无插值色；照片级超分候选 Real-ESRGAN，先查权重与伪细节。 |
| Sprite Sheet Packing | P1 | 同版本 atlas PNG + JSON，保留帧尺寸、偏移、边距和可核对的稳定 ID。候选见下。 |
| Pixel Animation / Frame Animation / Animation Timeline | P2 | 从已有帧或 `.ase` 文档提取帧、帧时长与 tags，输出 sprite sheet + manifest。优先评估 LibreSprite。首轮时间轴能力限导入导出。 |
| Skeletal Animation / Character Rigging | P2 动画处理，P3 自动绑定 | glTF 骨骼动画检查、压缩或固定格式转换。ozz-animation。自动权重与重定向待目标骨架及人工验收基线。 |
| Motion Generation | P3 | 需要动作数据权利、骨架契约、接触/抖动质量和计算成本证据。暂留动作处理与动作生成的明确产品边界。 |
| Particle System / VFX / Skill Animation | P2 特效打包，P3 自动创作 | Effekseer 固定工程的批量转换。技能交付需明确帧事件、循环、时间单位、发射点与引擎导入，参数生成另验。 |
| Tilemap | P2 | TMX/TSX 到 JSON 等受控导出，检查图层、碰撞、自定义属性和外部 tileset。Tiled。 |
| Procedural Generation / Terrain Generation | P2 高度图，P3 完整地形 | 固定 seed，用 FastNoise Lite 的 JS/C++ core 生成噪声样本，再编码高度图与参数快照。完整地形、网格、侵蚀和可通行性另验。 |
| Audio Processing / Sound Effects | P2 | 固定策略的转码、裁剪、响度与循环点校验用 FFmpeg。rFXGen 是短音效合成候选，按种子、时长和响度独立验收。 |
| 3D Asset Processing / Game Asset Conversion | P2 | glTF/GLB 固定格式检查或优化用 glTF Transform。引擎专用或混合格式转换按目标引擎分别验收。 |

## 4. GitHub 候选及许可审查

### 评估口径

技术评估以源码、许可证、发布记录和可执行入口为依据，以下资源消耗和集成等级是静态估计，实测列为工程准入。商业审核对象为固定构建的代码、传递依赖、预编译二进制、权重及重分发内容。MIT/Apache 通常允许商业使用并要求保留相应文本与声明。GPL/LGPL 依具体交付方式核对源码、许可提供与重新链接等义务。每个候选都需对最终构建做 SBOM、来源和公告复查。生成或转换产物保留输入素材的权利信息。

### 图像与资产处理

| 项目与维护证据 | 核心入口与部署、输入输出 | 许可、风险与成本 |
| --- | --- | --- |
| **Sharp / libvips** · Sharp 0.35.5，2026-09-27，仓库已锁定 | Node 原生绑定与 C libvips，CPU 无头 SDK。可取 resize/composite/encoder，静态 PNG/JPEG 字节 → PNG 与尺寸。按 Node-API、CPU 架构、glibc/musl 选固定构建。 | Sharp Apache-2.0。上游 libvips LGPL-2.1-or-later，当前锁定 Linux x64 预编译包标记 LGPL-3.0-or-later。分发镜像需核对实际许可证、源码供应和依赖声明。原生解码、像素膨胀及 ABI 是主要成本。资源低–中，接入低，维护中。 [发布](https://github.com/lovell/sharp/releases/tag/v0.35.5) · [Sharp 许可](https://github.com/lovell/sharp/blob/main/LICENSE) · [libvips 许可](https://github.com/libvips/libvips/blob/master/LICENSE) · [预编译声明](https://github.com/lovell/sharp-libvips/blob/main/THIRD-PARTY-NOTICES.md) · [安装矩阵](https://sharp.pixelplumbing.com/install/) · [安全](https://sharp.pixelplumbing.com/security/) |
| **mapbox/potpack** · 2.1.0，2025-07-14，发布节奏较稀疏 | 无运行时依赖的 JS ESM 布局核心。输入矩形 `w/h`，原地写入 `x/y` 并返回边界与填充率。用固定排序、padding 和单页 overflow 约束，PNG 合成复用 Sharp。 | ISC，商用分发保留版权和许可文本。内核无图像解码。限制矩形数量、单边及累计像素，避免布局超额和图集内存膨胀。资源低，接入低–中，维护低。 [发布](https://github.com/mapbox/potpack/releases/tag/v2.1.0) · [许可](https://github.com/mapbox/potpack/blob/main/LICENSE) · [内核](https://github.com/mapbox/potpack/blob/main/index.js) · [依赖](https://github.com/mapbox/potpack/blob/main/package.json) |
| **rembg** · 2.0.87，2026-11-06 | Python / ONNX Runtime，CPU 路线优先。可独立调用 `remove` 与指定 session，图片字节 → RGBA PNG 或灰度 mask。权重可由可信构建预置。 | MIT 代码。该版本默认 BRIA RMBG-2.0 的公开权重为 CC BY-NC 4.0，商用需另有协议。`u2netp` 仍须核对实际 ONNX 制品的来源、权利和转发范围。防止默认联网拉取，验证细线、半透明、像素轮廓及冷启动。资源中，接入中，维护中–高。 [发布](https://github.com/danielgatis/rembg/releases/tag/v2.0.87) · [许可](https://github.com/danielgatis/rembg/blob/main/LICENSE.txt) · [SDK 实现](https://github.com/danielgatis/rembg/blob/v2.0.87/rembg/bg.py) · [默认 session](https://github.com/danielgatis/rembg/blob/v2.0.87/rembg/session_factory.py) · [默认权重实现](https://github.com/danielgatis/rembg/blob/v2.0.87/rembg/sessions/bria_rmbg.py) · [权重条款](https://huggingface.co/briaai/RMBG-2.0#model-details) |
| **Real-ESRGAN-ncnn-vulkan** · 0.2.0，2022-04-24，已发布二进制较旧 | C++/ncnn/Vulkan，无头 CLI。PNG/JPEG/WebP → 放大图。须有兼容 Vulkan 运行环境，按模型与 tile 测 CPU、RAM、VRAM 和输出像素。 | CLI 仓库 MIT，Python 主项目 BSD-3-Clause。核对发布包、ncnn、编解码器、精确权重及制品条款。以最近邻作为像素素材基线。原生旧依赖、显存和伪细节使资源中–高、接入中–高、维护高。 [发布](https://github.com/xinntao/Real-ESRGAN-ncnn-vulkan/releases/tag/v0.2.0) · [CLI 许可](https://github.com/xinntao/Real-ESRGAN-ncnn-vulkan/blob/master/LICENSE) · [Python 项目许可](https://github.com/xinntao/Real-ESRGAN/blob/master/LICENSE) · [CLI 实现](https://github.com/xinntao/Real-ESRGAN-ncnn-vulkan/blob/master/src/main.cpp) |
| **SAM 2** · GitHub Releases 无正式发布，采用前需选择固定提交 | Python/PyTorch predictor，无头 SDK。RGB 图与点/框 prompts → masks 与置信分数，可封装静态图推理子集。GPU 部署需核对 PyTorch/CUDA 与模型组合。 | 上游代码及官方 checkpoints Apache-2.0，核对第三方制品条款。仅接受信任的固定权重。限制多轮提示、分辨率及并发，评估轮廓质量与冷启动。资源高，接入高，维护高。 [发布](https://github.com/facebookresearch/sam2/releases) · [提交历史](https://github.com/facebookresearch/sam2/commits/main/) · [许可及权重声明](https://github.com/facebookresearch/sam2#license) · [Predictor 实现](https://github.com/facebookresearch/sam2/blob/main/sam2/sam2_image_predictor.py) · [安装条件](https://github.com/facebookresearch/sam2/blob/main/INSTALL.md) |

### 动画、特效与游戏生产

| 项目与维护证据 | 核心入口与部署、输入输出 | 许可、风险与成本 |
| --- | --- | --- |
| **LibreSprite** · 1.3，2026-10-02 | C++ 应用的 `--batch` 独立进程。`.ase` 或支持的输入 → PNG 与帧数组/字典 JSON。批处理入口已存在。验证目标系统的构建、显示依赖和文件兼容性。 | GPLv2 及随附依赖条款。可商用，二进制分发须履行适用 GPL 义务。限制解码帧数和总像素，核对帧时长、tags 与图层语义。资源低–中，接入中，维护中。 [发布](https://github.com/LibreSprite/LibreSprite/releases/tag/v1.3) · [许可](https://github.com/LibreSprite/LibreSprite/blob/v1.3/LICENSE.txt) · [CLI 实现](https://github.com/LibreSprite/LibreSprite/blob/v1.3/src/app/app_options.cpp) |
| **ozz-animation** · 0.17.0，2026 发布 | C++ offline/runtime 库与无头工具。`gltf2ozz` 将支持的 glTF animation/skin 转为 Ozz 优化的运行时骨架和动画。也可提取 offline core。FBX 路径依赖 Autodesk FBX SDK。 | MIT，商用保留声明，并复核第三方依赖。采用条件是目标引擎消费 Ozz；先限嵌入式 glTF、骨骼/轨道/关键帧上限。资源中，接入中–高，维护中。 [发布](https://github.com/guillaumeblanc/ozz-animation/releases) · [许可](https://github.com/guillaumeblanc/ozz-animation/blob/master/LICENSE.md) · [构建与独立库](https://guillaumeblanc.github.io/ozz-animation/documentation/build/) · [格式功能](https://guillaumeblanc.github.io/ozz-animation/documentation/features/) |
| **Effekseer** · 1.80.8，2026-10-30 | 官方有 Linux 包。`-cui` 批量把受控 `.efkproj` 导出为 `.efk`，应用 CLI 可单独封装。目标 Linux 是否需要额外图形库待测。技能帧同步和预览需目标引擎单独验证。 | MIT，商用保留声明。纹理、模型、材质和第三方运行库逐一核对。仅允许项目内依赖，禁止网络访问和动态插件。资源中，接入中–高，维护中–高。 [发布](https://github.com/effekseer/Effekseer/releases) · [许可](https://github.com/effekseer/Effekseer/blob/master/LICENSE) · [官方 CUI 合同](https://effekseer.github.io/Helps/18x/Tool/en/ToolReference/index.html#command-line) |
| **Tiled** · 1.12.2，2026-05-27 | C++/Qt。CLI 批量导出 TMX/TSX 到受控 JSON，Linux 文档注明需要 Xvfb。可考察 `libtiled` 的独立 reader/writer，代价是独立构建及 Qt 依赖。 | 编辑器 GPL，`libtiled` 为 BSD 条款，须核对目标文件和 Qt 分发。解析 XML、外部 tileset、无限地图分块时限制引用和总格数，禁用脚本扩展。资源中，接入中，维护中。 [发布](https://github.com/mapeditor/tiled/releases/tag/v1.12.2) · [总体许可](https://github.com/mapeditor/tiled/blob/v1.12.2/COPYING) · [reader 及文件许可](https://github.com/mapeditor/tiled/blob/v1.12.2/src/libtiled/mapreader.cpp) · [导出合同](https://github.com/mapeditor/tiled/blob/master/docs/manual/export.rst) |
| **FastNoise Lite** · 1.1.1，2024-03-05，2026 年仍有提交 | 纯 JS 或 C++ 噪声核心，CPU 无头。seed、坐标与 octave 参数 → 标量样本。封装定义高度范围、量化和输出文件。 | MIT。锁定实现语言、版本和 seed 行为。限制网格、octaves 和内存，留存样本黄金值。资源低，接入低，维护低。 [发布](https://github.com/Auburn/FastNoiseLite/releases/tag/v1.1.1) · [提交](https://github.com/Auburn/FastNoiseLite/commit/785f37a9ad76e283586a379675085f2063ae03f7) · [许可](https://github.com/Auburn/FastNoiseLite/blob/v1.1.1/LICENSE) · [JS 核心](https://github.com/Auburn/FastNoiseLite/blob/v1.1.1/JavaScript/FastNoiseLite.js) |
| **FFmpeg** · 9.0.2，2026-09 系列更新 | C 无头 `ffmpeg`/`ffprobe`。建议从固定 PCM WAV 解析、裁剪、重采样和响度分析开始。可使用受控单用途二进制配置。其他解码和 Ogg 取决于构建。 | 默认 LGPL-2.1-or-later，GPL 或 nonfree 构建选项改变分发条件。核对实际构建和 codec 专利。以固定参数、文件协议、demuxer、codec 和 filter allowlist 限制解析。资源低–中，接入中，维护高。 [源码](https://github.com/FFmpeg/FFmpeg) · [发布](https://www.ffmpeg.org/download.html) · [法律和构建条款](https://www.ffmpeg.org/legal.html) · [CLI 合同](https://ffmpeg.org/ffmpeg.html) |
| **rFXGen** · 5.0 发布记录 | C 的 `rfxgen.h` 合成核心可脱离编辑器包装。受控参数/种子 → PCM 样本，由 wrapper 写 WAV。验证目标构建所需内存、随机数和 Raylib 依赖。 | zlib，商用可用，保留适用声明并标示修改。限制时长、采样率、振幅和噪声参数。建议仅接结构化参数，便于测同种子、限幅及无截断。资源低，接入低–中，维护低–中。 [发布](https://github.com/raysan5/rfxgen/releases) · [许可](https://github.com/raysan5/rfxgen/blob/master/LICENSE) · [独立合成头文件](https://github.com/raysan5/rfxgen/blob/master/src/rfxgen.h) |
| **glTF Transform** · 4.5.1，2026-09 npm 发布记录 | Node/TypeScript，独立 `NodeIO` + functions 或 CLI。优先内部嵌入式 GLB → GLB 和检查报告。后续逐一开启外部 codec。 | MIT。限制外部 URI、缓冲、三角面和贴图体积。比较处理前后的 skin、animation、材质语义，避免破坏引擎导入。资源中，接入中，维护中。 [许可](https://github.com/donmccurdy/glTF-Transform/blob/main/LICENSE.md) · [版本元数据](https://registry.npmjs.org/@gltf-transform/core) · [NodeIO](https://gltf-transform.dev/modules/core/classes/NodeIO) · [CLI 合同](https://gltf-transform.dev/cli) |
| **Blender** · 5.2.4 LTS，2026-11-10 | 独立 C++ 进程 `--background` 和受信任脚本，按目标选 FBX/glTF/GLB，可做骨骼检查、烘焙及高级转换。部署工件、CPU、内存及渲染资源较重。 | GPL，分发程序/修改版须履约，输出还需核对素材自身许可。关闭自动执行，仅运行固定脚本，限制外部路径与依赖。资源高，接入高，维护高。有批处理需求和明确验收格式后复审。 [发布](https://www.blender.org/releases/5-2/) · [许可](https://github.com/blender/blender/blob/main/COPYING) · [输出权利 FAQ](https://www.blender.org/support/faq/) · [CLI 实现](https://github.com/blender/blender/blob/main/source/creator/creator_args.cc) |

Aseprite 当前 EULA 对源码及构建分发有专门约束。公开仓库的素材格式可用于兼容性研究，正式服务优先在 LibreSprite 的 GPL 和构建条件内验证对应能力。 [Aseprite EULA](https://github.com/aseprite/aseprite/blob/main/EULA.txt)

## 5. 首批工具推荐与 Agent 契约

**首批建议 `image.normalize@1`。** 使用已锁定 `sharp@0.35.5`。单张静态 PNG/JPEG，读取固定的项目 AssetVersion，按 EXIF 调整方向并输出 sRGB PNG，保留透明度，去除输入 EXIF/XMP，支持 `contain` / `inside` 与像素素材用的 `nearest`。默认禁止放大，后续再评估蒙版、合成与 atlas。实现验证仅允许受控来源，Image Promotion 仍由当前权限和发布门禁决定。 [Sharp Resize API](https://sharp.pixelplumbing.com/api-resize/) · [Sharp Output API](https://sharp.pixelplumbing.com/api-output/) · [依赖锁定](../../package-lock.json#L6249)

**第二个验证候选 `sprite.atlas.pack@1`。** 比较 potpack + Sharp 的单页 PNG/JSON 与现有 Phaser 3.90.0 模板导入需求。先限制旋转、裁切和自动缩放，给 overflow 单独错误码，验收稳定帧名、padding、帧边界、双文件哈希及导入后的像素位置。背景去除等到权重核查与质量基线完成后再进入开发评审。 [potpack 布局核心](https://github.com/mapbox/potpack/blob/main/index.js) · [Phaser 起步工程](../../server/game-engine-templates/phaser/package.json)

独立处理器的尺寸范围建议为 1–2048 整数。`contain` 输出指定尺寸和居中透明 padding，`inside` 保持比例且输出可小于上限。两者都限制主体像素放大。Agent 与 Workflow 的冒烟验证先开放一个固定档位，例如下方的 1024×1024、`inside`、`nearest`。部署的有效 Schema 及已确认快照记录实际允许的档位或参数。

Agent 请求示例。项目、用户、预算、任务、确认及幂等键由宿主绑定。

```json
{
  "toolId": "image.normalize",
  "toolVersion": 1,
  "input": {
    "source": { "assetId": "<uuid>", "versionId": "<uuid>" },
    "maxWidth": 1024,
    "maxHeight": 1024,
    "fit": "inside",
    "resampling": "nearest"
  }
}
```

Agent 完成后收到限长的结构化引用。排队回执先返回 `invocationId`、`executionId` 与状态，后续通过现有授权任务接口读取最终结果。

```json
{
  "invocationId": "<uuid>",
  "status": "succeeded",
  "executionId": "<uuid>",
  "outputs": {
    "image": { "kind": "material", "materialId": "<uuid>", "sha256": "<sha256>" },
    "metadata": { "mediaType": "image/png", "width": 512, "height": 512, "sizeBytes": 12486 }
  }
}
```

- 输入 Schema 禁止未知字段，检查 UUID 结构、整数范围与枚举。服务端查同项目、同父 Asset、未 tombstone 的固定版本及 Material，校验 MIME、长度、digest、文件识别与解码结果。任务中途切换 Asset 当前版本，输入仍固定为已确认版本。
- 目标状态沿用宿主的排队、运行、成功、失败、取消和 `outcome_unknown`。错误码映射到现有状态，例如 `INVALID_INPUT`、`INPUT_UNAVAILABLE`、`NOT_AUTHORIZED`、`QUOTA_EXCEEDED`、`DEADLINE_EXCEEDED`、`OUTPUT_INVALID`、`CANCELLED`。面向 Agent 的错误省略路径、stderr 和凭证，跨项目资源按现有不可见语义处理。
- 计划预检估算输入像素量、输出上限和成本上限。确认绑定工具版本、输入与预算，超出确认范围时要求新计划。运行前以项目和运行的并发、像素/CPU 权重、暂存和产物配额做原子预留，结算只记一次，记录 CPU 时间、墙钟耗时、峰值内存、读写及产物字节。纯本地处理不记模型 token。
- 使用项目、提交者、TaskRun、步骤和已确认输入摘要派生幂等键，固定版本与 Schema 纳入请求指纹。相同键与同输入返回既有 Run/结果，冲突拒绝。只有能判定未发布或同对象可安全对账时才自动重试。租约失效或发布结果未知时进入已有恢复路径。

## 6. Workflow 和 Asset 集成

**Workflow 负责媒体处理和发布。** Agent 通过版本化 Server Tool 条目委托到预先批准的 Workflow Definition revision。宿主用既有执行服务、当前 Session、项目权限和幂等键创建 WorkflowExecution，按 `invocationId → executionId` 持久关联。Workflow 保留自己的兼容 TaskRun，Agent 用同一执行结果推进自己的步骤，预算和二进制只在 Workflow 侧记一次。用既有幂等键重读结果，覆盖子执行创建后、Agent 关联写入前重启的窗口。等待子执行时释放 Agent Worker 占用并保留持久检查点。现有 Worker 对未决重复 Invocation 的处理需有针对该条目的最小恢复分支。取消沿既有执行控制传播；如结果已先提交，沿现有留存策略读取。暂停后停止新派发，保留已开始的子执行及其引用，在恢复时对账一次。 [Workflow Execution API](../../server/src/modules/workflow-runtime/api.ts#L50) · [Agent 恢复检查](../../server/src/modules/agent-runtime/runner.ts#L92)

```mermaid
flowchart LR
    A[Agent 已确认计划] --> B[Server Tool Registry 与授权]
    B --> C[固定版本 WorkflowExecution]
    W[Workflow 定义与固定输入] --> C
    C --> D[Workflow Worker 与 Tool Adapter]
    D --> E[隔离进程处理已校验素材]
    E --> F[已发布 Output 与来源]
    F --> G[显式保存为 AssetVersion]
    F --> H[Agent 返回产物引用]
```

- **Node。** 建议初版 `tool.image.normalize@1`，参数与端口由共同描述推导。输入用 `material.image@1` 固定引用并经宿主解析，输出用 `material.image@1` 与 `json@1`。执行 API 当前只接受固定 AssetVersion 绑定和有限运行配置。可独立验证单工具的完整参数合同，再通过固定 Definition revision 只开放预设档位。若首版开放任意合同内参数，需增加窄的工具运行参数绑定，参数在快照和请求指纹中冻结，并验证旧 API 兼容。当前图片解析与 Canvas 约束需要专门的接入测试。画布后续可按当前绑定方式展示。 [执行 API](../../server/src/modules/workflow-runtime/api.ts#L48) · [Runtime 端口校验](../../server/src/modules/workflow-runtime/executor.ts#L40) · [Canvas 专用限制](../../server/src/modules/workflow-runtime/api.ts#L120)
- **发布。** 校验输出 Schema、PNG 头、完整解码、尺寸和哈希。使用 Workflow staging、冻结输出清单和租约保护的提交，提交成功后才对用户可见。取消或撤权时禁止后续发布，使用持久化清理与引用保护清除无主暂存对象。跨 PostgreSQL 与对象存储按现有恢复边界处理。 [Output Staging](../../server/src/modules/workflow-runtime/output-staging.ts#L47) · [Output Recovery](../../server/src/modules/workflow-runtime/output-recovery.ts)
- **资产化。** 默认产物为运行结果。用户显式保存时调用现有 Promotion，按权限新建 Asset 或在契约支持并经确认时追加版本。保留 workflowExecutionId、NodeRun/Attempt、原始输入版本、工具构建摘要和 output digest。通过执行快照、Material 和 Promotion receipt 串联已有来源字段。 [Promotion](../../server/src/modules/workflow-runtime/promotion.ts#L31) · [固定版本与来源](phase-09/asset-integration.md#固定引用)
- **多文件。** Atlas 在同一 Attempt 用两个输出端口提交 PNG 和限长 JSON。JSON 记录 atlas SHA-256 与帧边界，PNG 和 JSON 成对校验。独立 Run/Manifest 作为完整制品来源。正式保存或导出成引擎可消费的同版本文件组前，先确认现有产物保留能力、包内格式与显式保存语义，必要的 AssetVersion 扩展单独提案。音频与 3D 在增加可验证二进制端口和对象发布路径后才开放。

工具产物通过固定版本 Material 进入游戏工程快照。工程构建与试玩由 Game Runtime Sandbox 负责。Agent Skill 可以引用能力 ID、版本及输入需求，运行授权、成本和产物成功状态来自工具宿主。 [Game Runtime Sandbox 提案](game-runtime-sandbox.md) · [Game Skill 提案](game-skill-training-proposal.md)

## 7. 安全与执行隔离

| 边界 | 实施建议与验证 |
| --- | --- |
| 身份与提交 | 复用 session/CSRF、Membership 与项目作用域。按既有权限在排队、实际派发、提交和读取时复核。Agent 委托需 `agent.execute` 加 `workflow.execute`，输入使用对应读权限，正式资产化另查 `asset.write`。已入队任务遇权限回收时停止后续外部处理与发布。 |
| 进程与权限 | 现有 decoder 有 Linux cgroup v2 硬内存/PID及子进程限时。新 Runner 以无特权隔离进程或目标已有容器边界运行，禁止网络、清理环境，根目录只读，仅挂载已验证输入与单次有配额的临时输出目录。用固定二进制、固定参数映射、`shell: false`，应用进程持有 PG/对象凭证。按目标宿主证明 CPU、内存、PID、磁盘、输出字节及 wall time 限制生效。 [当前 cgroup 实现](../../server/src/modules/workflow-runtime/media-isolation.ts#L6) · [Decoder 调用](../../server/src/modules/workflow-runtime/media.ts#L18) |
| 输入与输出 | 用 digest 管理受控副本与固定引用。拒绝用户 URL、任意路径、脚本、插件和额外协议。按实际 MIME、尺寸、帧数、元数据和累计解码像素限制。格式含外部依赖时只解项目固定依赖，阻断越界路径、符号链接、隐式远程请求和超额解包。所有输出先隔离验证，再原子发布引用。外部输出与文件内容按数据处理，Agent 只收到已验证结构和固定引用。 |
| 中断与成本 | 本地计算以 AbortSignal 通知，超时或撤销按短宽限期终止进程组并确认退出。租约 fencing 拒绝迟到写入。配额超限在派发前拒绝，同时回收已预留配额。对重复提交、任务取消、Worker 意外退出、对象写入确认丢失和 PG 提交失败演练。 |
| 供应链 | 按平台固定依赖、实际构建包/镜像、权重 digest、来源和许可证。审查历史安全公告及修复版本。模型权重由构建或受控过程预置，运行环境默认无下载。停止发布和回滚时保留历史可读性。 |
| 审计与恢复 | 记录 project、操作关联 ID、版本、资源指标、稳定错误码和最小来源。日志限量，外部工具原文、用户路径、提示、密钥不公开。恢复按操作快照、digest 和引用安全对账，保留合法已提交结果并回收无主对象。 |

## 8. 分阶段实施计划

| 阶段 | 建议范围 | 退出条件 |
| --- | --- | --- |
| 0 评审 | 确认 `image.normalize@1`、规范化首版行为、Workflow 承载方式与目标隔离环境。 | 明确开发与生产的独立准入，核对候选构建与现行部署能力。 |
| 1 工具独立验证 | 用现有 Sharp 在合格环境做测试夹具与可重复处理，验证隔离、资源预算、边缘图像质量和依赖清单。 | 独立工具验收通过，输出合同与资源上限能写进 Registry。 |
| 2 Workflow 验证 | 增量注册一个能力和一个节点。接入固定 AssetVersion 输入、输出验证、暂存、发布、恢复与显式 Promotion。 | Workflow 在隔离项目闭环，正常和失败均能从固定版本、NodeRun、Output 到 Material 回查。 |
| 3 Game Agent 验证 | 批准一个版本化计划条目，复用权限、确认与任务状态。建立持久化委托、重启恢复和结果跟踪。 | 不更换 LLM 即可产生真实产物。更换规划 Provider 或用测试计划也可执行同一版本合同，通过权限、预算及恢复专项。 |
| 4 扩展 | 核对 atlas 引擎导入、sidecar 交付后评审新增工具。去背景需权重许可与质量验收。 | 每项候选独立满足准入。生产启用需目标环境资源、运维和发布批准。 |

## 9. 工具独立验收标准

独立验收以固定输入夹具、固定工具版本和资源配置调用 Adapter 或隔离 Runner。验收入口不依赖页面、LLM、TokenBox 或可用网络。Workflow 和 Agent 分别在此之后验收接线。

| 验收项 | 通过标准 |
| --- | --- |
| 正常输出 | 透明 PNG、带方向的 JPEG、测试 ICC 色彩、奇数尺寸、像素图和边界尺寸成功。输出通过独立解码，方向、色、尺寸、透明度、插值和隐私元数据符合合同，输入原文件不变。 |
| 重现性 | 同一构建、平台、输入 digest、参数重复运行 3 次，解码像素与关键元数据一致，固定部署内输出 digest 一致。不同构建或平台的字节一致性另外验收。随机工具记录 seed，非确定性模型另设质量阈值。 |
| 输入拒绝 | 格式不符、损坏/截断、动画或多页、超像素/字节、未知参数或非法参数均返回稳定错误。失败无已发布对象或 AssetVersion。 |
| 进程隔离 | 证明无网络、凭证、临时目录外读写权限。超限时 Runner 可终止，API/Workflow Worker 及同级任务存活。已请求取消且尚未发布的结果不可见。 |
| 性能 | 基准夹具至少 30 次，其中包含暖启动与冷启动。记录 p50/p95、峰值 RSS、CPU、磁盘和输出字节。试点建议 4 MP 图片暖态 p95 ≤ 2 秒、硬截止 10 秒、单作业内存上限先按 256 MiB 测量。以目标 Linux 环境测量后确认配置。 |
| 计量与恢复 | 三次重复请求只发布一次、结算一次。模拟进程重启、租约变更、存储与 PG 提交分离故障，对账结果保持可读且无重复 AssetVersion。多文件测试保留 PNG/JSON 同一输出清单并检查引用一致性。 |
| 兼容与授权 | 同一已授权固定 Workflow 可由 Agent 或无模型测试入口运行。越权、撤权、跨项目 ID、删版及版本不可用按宿主策略拒绝。旧计划和旧 Run 可读，停用后旧产物按现有授权可读。 |
| 发布材料 | 有固定版本、依赖证据、许可证与声明、预置构建 digest、边界测试结果、资源测量、清理和回退手段。各工具独立提交验收证据。 |

## 10. 本轮验证

- **类型、Lint、构建通过。** `npm run typecheck -- --incremental false`、`npm run lint`、`tsc -b --incremental false` 与 Vite 生产构建均通过。构建产物写至临时目录。
- **现有专项 75/75 通过。** Server Tool Contract、Workflow Graph Contract 和 mock Provider 共 63 项。直接解码回归 9 项、Workflow 产物 canonical digest 1 项、Image Promotion 客户端重放和错误投影 2 项。
- **待实施验证。** 候选项目的资源等级为静态估计。本轮没有安装或 Fork 候选项目，也未验证新工具实际输出、PostgreSQL / 对象存储端到端链路、目标 Linux Sandbox 或生产部署。

首轮待确认的实施范围为 `image.normalize@1` 的独立验证。Workflow 与 Agent 接线依次以阶段退出条件进行验收，外部候选的安装和接入单独确认。

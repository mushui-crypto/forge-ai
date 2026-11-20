# FORGE AI｜Game Skill Training 首轮方案

**待确认 · 2026-11-20**

建议先编写 **Game Design** 和 **Gameplay Design** 两个独立 Skill，用不同类型的原创游戏任务验证它们是否分别改善范围决策与规则规格。**Game Development** 优先准备可执行评测夹具，候选阶段先验证一条 Web 2D 工程链路。其余三项保留专项用例，按独立产物和评测差异决定启用时机。六项都是能力候选，以下版本、预算和门槛均待评审。

本轮交付审查和方案。确认后的第一步是离线知识编写与评测。Game Agent 接入、真实计费评测及任何生产发布均以各自的批准和证据为准。

## 1. 现有 Skill 能力审查

审查对象为本地工作树（HEAD `6975196`，含已有在制改动）和 FORGE AI Notion 项目内可读记录。仓库架构首页含历史快照。以当前源码核对工程行为，以 Notion 研发状态核对验收范围和产品决策。 [仓库架构](README.md#L3) · [Notion 研发状态](https://app.notion.com/p/415ac9046c558112a302ec7d4092c985) · [Notion 工程规范](https://app.notion.com/p/410ac9046c55814a8c55d261dbfa0485)

| 审查对象 | 已有能力和实际边界 | 对 Skill 建设的影响 |
| --- | --- | --- |
| 项目 Skills | 在仓库源码及配置中未发现项目 `SKILL.md`、业务 Skill 装载器、版本发布或专业评测器。现有 Invocation 类型及 SQL 约束只支持 `model` 和 `tool`。`SkillInvocation` 出现在目标数据模型。 | 以 0 个已核实的 FORGE 专业 Skill 为清点基线。宿主 Codex 的开发 Skills 和 Agent 工具注册表各有独立职责。 [Invocation 类型](../../src/infrastructure/repository/agent-runtime-repository.ts#L12) · [数据库约束](../../server/src/persistence/migrations/001_initial.sql#L172) · [目标模型](cross-phase-integration/03-target-data-model.md#L50) |
| 知识与项目事实 | `GameSpecification` 已具版本、目标、平台、引擎、规则和假设，随项目上下文进入 TaskRun。D03-E01 可读取固定版本的 Brief、Plan、Workflow。可读项目资料中未找到独立领域知识库、案例库或检索服务的实现证据。 | 复用既有同项目事实，领域资料及案例独立版本化。保留事实、假设和建议各自的来源。 [领域契约](../../src/infrastructure/repository/domain.ts#L7) · [执行快照](../../server/src/modules/server-mode/service.ts#L237) · [D03-E01](phase-09/d03-e01/context-contract.md) |
| Game Director 与工具 | Server Mode 已有项目会话和 Task/Run 队列。`DirectorService.submit` 固定项目上下文；Worker 在 `director.plan` 组合指令、对话和快照，调用既有模型适配器，随后用已有 schema 和工具规则校验。Local Mode 走独立的 Mock 链。 | 现有模型适配器、Worker、工具权限和故障恢复可以承接未来窄范围试验。项目资料仅按现有权限读取。 [Director 提交](../../server/src/modules/agent-runtime/director.ts#L167) · [规划入口](../../server/src/modules/agent-runtime/runner.ts#L210) · [模型派发与恢复](../../server/src/modules/agent-runtime/runner.ts#L281) · [Local/Server 边界](README.md#L9) |
| 生产计划闭环 | D03-E 已隔离验收固定上下文、Proposal 预览和人工审查、Draft 应用及发布来源追溯。预览接入受 Fixture 门禁控制；正式生产准入有独立流程。 | 接入试验先验证自然语言专业建议。后续结构化 Proposal 仍走人工审核、显式发布及各自的执行条件。 [D03 集成验收](phase-09/d03-gate-01/acceptance-report.md) · [Notion 研发状态](https://app.notion.com/p/415ac9046c558112a302ec7d4092c985) |
| 游戏工程 | 当前工作树含 Godot、Phaser、Cocos Creator 固定起步模板和本地 CLI。Notion 11 月 20 日记录 Godot 与 Phaser 完成 Web 构建及 Chrome 试玩，Cocos 3.8.8 完成微信小游戏包构建，真机试玩待验。云构建与 Director 自然语言改工程待接入。 | 起步工程可冻结为开发评测夹具。固定 2D 收集示例仅用于工具链验证。 [起步工程](../../README.md#L66) · [Notion 研发状态](https://app.notion.com/p/415ac9046c558112a302ec7d4092c985) |

Notion 已确认单一 Game Director 作为主创作入口，并规划了 Skill Registry、路由、许可核查和生命周期。保留这一方向，首期实现规模由离线增益决定。Notion 11 月 20 日最新隔离复验记录为 670 通过、0 失败、7 跳过，类型检查、Lint 和构建通过。该数字来自研发记录。方案审查另在 Node 24.18.0 复跑本地 Agent Mock、Service、Runtime、Next Step 与 Server Tool 契约五个脚本，15 通过、0 失败、0 跳过。首轮 Skill A/B、真实 Provider、全量测试、类型检查、Lint 和构建没有重新运行。 [Notion 项目总览](https://app.notion.com/p/411ac9046c5581a29b22fffd2091b287) · [Notion 研发状态](https://app.notion.com/p/415ac9046c558112a302ec7d4092c985) · [现有 Agent 回归](../../scripts/p08-agent-runtime.test.mjs)

## 2. 游戏专业能力分类体系

以四个领域组织知识，用 Notion 已规划的目录主类别登记具体 Skill。每个 Skill 有一个主类别，可附多组标签。引擎、平台、2D/3D、项目阶段和产物类型作为筛选维度。玩法、题材和商业模式由项目事实决定。 [Notion Skill 分类](https://app.notion.com/p/410ac9046c55814a8c55d261dbfa0485)

| 知识领域 | 能力 | 主要产物与目录映射 |
| --- | --- | --- |
| 游戏设计 | Game Design、Gameplay、Mechanics、Game Loop、Economy、Progression、Balance | 设计简报、规则规格、资源循环图、数值模型、游测计划。映射 Game Design。 |
| 游戏内容 | Narrative、World Building、Character、Level、Quest、Combat、Ability | 世界设定与叙事约束走 Narrative；地图、关卡与空间任务走 World & Level；战斗、能力及其交互规则走 Game Design。角色可按人物设定或玩法规格选主类别。 |
| 游戏美术 | Art Direction、Concept Art、Environment Art、Character Art、Game UI、Animation、VFX、Sprite Sheet、Asset Specification | 美术方向、视觉规范、资产清单、图集及导入验收。依交付映射 2D Art、3D Art、Animation & VFX 或 Asset Pipeline。 |
| 游戏工程 | Architecture、Development、Engine、Performance、Testing、Optimization | 技术方案、最小改动、构建日志、复现步骤、测试与性能证据。映射 Game Engineering、Testing & QA、Build & Release。 |

Audio、Workflow & Agent 延用既有目录规划，按需求扩展。跨领域复用知识引用和输入/输出约定。比如玩法可把机制规格交给战斗或数值 Skill，工程消费已有规格并保留源版本。

## 3. Skill 标准结构

采用可移植的 `SKILL.md` 约定，用 Forge 随包清单和评测文件承载机器可读元数据。建议逻辑结构为 `<skill-id>/SKILL.md`、`manifest.json`、`references/`、`examples/`、`evals/`、`CHANGELOG.md`。首批指导型 Skill 只需要文本、可选结构化示例和评测资料。发布时生成轻量目录索引，目录项可以在读取正文前完成初筛。 [Agent Skills 规范](https://agentskills.io/specification)

| 标准项 | 首批要求 |
| --- | --- |
| Metadata、Description、Trigger Conditions | `SKILL.md` frontmatter 提供标准 `name` 和 `description`。清单记录稳定 ID、Skill 版本、清单版本、主类别/标签、维护人、生命周期、适用范围、来源/许可、正例与反例触发条件、依赖、负载摘要和内容哈希。 |
| Domain Knowledge、Methods、Instructions、Constraints | 概念和因果解释应有来源和适用条件。方法说明何时适用、替代做法及取舍。指令指定必查条件、必要的中间验证和需要澄清的输入。约束写清用户硬条件、证据等级及失败行为。允许 Agent 按任务选择和组合方法。 |
| References、Examples、Anti-patterns | 每项参考用来源 ID 对应到具体文档、版本或时间戳。示例含输入、关键判断、合格结果与局限。反例说明误用信号和改正原则。评测保留题的答案与样例分离，避免泄题。 |
| Tool Requirements | 列出可选能力 ID、授权与运行前提、缺失时的指导型输出。首批 P0 可在零工具下产出建议。命令、联网、素材写入与引擎操作由已有工具合同授权。 |
| Output Specification、Quality Checklist | 写明适用输入、输出字段或文本结构、单位、验证方法及未验证标记。区分必需产物与可选补充。质量检查必须能从输出或实际运行证据判断。 |
| Evaluation Cases、Version History | 案例包含夹具、Expected Route、必需交付、可接受解法、硬断言和评分说明。变更日志关联旧/新版本、影响、评测集版本和结果。每次发布固定 Skill ID、版本及内容哈希。 |

建议采用语义版本。主版本覆盖输出契约或触发语义的不兼容变化；次版本扩展兼容能力；修订版本用于兼容修正。同版本内容哈希不可替换。Skill 版本与清单格式、评测集和引用版本独立。依赖用固定版本并拒绝循环。模型、工具、Workflow 和项目数据分别沿用自身版本机制。

## 4. 首批 Skill 优先级

优先级按任务适用广度、交付可验证性、已有夹具和加载成本排序。首批维护两个短小正文，把引擎、题材和专项方法拆成按需附件。

| 顺序 | 候选 | 范围与交付 | 拆分或合并决策 |
| --- | --- | --- | --- |
| 1 · P0 | Game Design | 从目标体验、平台、资源和工期形成设计简报、范围取舍、核心循环概述和首测假设。 | 独立，负责方向和范围。可摘要 Gameplay 的交互，不重复规则手册。 |
| 2 · P0 | Gameplay Design | 从约束形成可实现的机制规格、状态与事件顺序、反馈、失败/重置以及可复现测试轨迹。 | 独立，负责行为规格。Mechanics 和 Game Loop 首版作为正文中的方法或按需引用。 |
| 3 · P1 | Game Development | 按已有工程约束给出可运行的最小改动和构建/测试证据。先在 Phaser 3.90.0 起步工程副本里验证 Web 2D 链路，纯 JS 夹具单独验证规则逻辑。 | 保持通用工程正文；把引擎版本、构建和导入细节拆成适配参考。当前三引擎资料可登记，逐引擎验证后扩展。 [现有 Phaser 依赖](../../server/game-engine-templates/phaser/package.json#L12) · [Runtime 试点提案](game-runtime-sandbox.md) |
| 4 · P1 | Game Balance | 给定经济、成长和胜负目标，输出可复算的分布、关键假设、敏感性和验证方案。 | 独立候选。先用概率与约束案例验证；数据跑分和游测结果分开记录。 |
| 5 · P2 | Combat Design | 面向虚构游戏规则，产出节奏、预告、生效/恢复状态、对策和可读性规格。 | 先作为 Gameplay 按需参考候选。对比 Gameplay 单独加载与加入战斗参考，持续有独立增益再拆 Skill。 |
| 6 · P2 | Game Art | 先验证可交付的美术规格、图集与导入验收，随后扩展方向、动画、VFX、2D/3D。 | 暂以 Game Art 作为能力组。首个可独立评测候选是 Asset Specification；Art Direction 等有独立需求后再拆。 |

Game Design 与 Gameplay Design 分别评测，组合案例再检查同一项目是否能从范围推导到行为规格。首期无需为每个术语建立单独的 Skill。

## 5. 专业知识来源清单

外部来源查阅日期为 2026-11-20。引擎规范锁项目实际版本；制作案例保留原项目和平台约束；授权按实际使用的文件和素材核查。

| 来源 | 可提炼的知识与适用范围 | 授权和时效 |
| --- | --- | --- |
| Hunicke、LeBlanc、Zubek 的 MDA 论文 | 把机制、运行时行为和目标体验连成设计假设，适用于核心循环与游测设计。 | 原始论文作为理论出处；未核实再分发授权，引用链接并自写方法。 [原论文](https://www.cs.northwestern.edu/~hunicke/MDA.pdf) |
| GDC《Offworld Trading Company》开发复盘 | 从经济竞争构建非战斗策略体验，可用于比较早期原型、交互复杂度和范围取舍。 | 2017 年历史案例。只引用公开页面，具体复盘结论在逐段核实后入库。 [GDC Vault](https://www.gdcvault.com/play/1024297/-Offworld-Trading-Company-An) |
| GDC《Designing Celeste》与《Creating Readable VFX》 | 关卡教学与挑战节奏、战斗视觉层级。用于观察与复盘，内部示例使用原创内容。 | 演讲页供查阅，素材和关卡的再利用需逐项许可。 [Celeste](https://www.gdcvault.com/play/1024307/Level-Design-Workshop-Designing-Celeste) · [VFX](https://gdcvault.com/play/1034360/Attention-Overload-Creating-Readable-VFX) |
| Riot Games 平衡与清晰度开发日志 | 按玩家群体分层看指标，观察技能反馈和信息层级。阈值按 Forge 项目的人群、样本及目标校准。 | 工作室的一手历史案例，保留链接和原创归纳。 [平衡框架](https://www.leagueoflegends.com/en-gb/news/dev/dev-balance-framework-update/) · [清晰度](https://www.leagueoflegends.com/en-us/news/dev/clarity-in-league/) |
| Godot 官方文档与示例项目 | 场景、节点、输入、动画图集和 Web 导出，按实际 Godot 4 小版本和导出模板验证。 | 引擎为 MIT，官方文档为 CC BY 3.0。官方示例仓库的第三方文件单独查许可。 [许可说明](https://docs.godotengine.org/en/stable/about/faq.html) · [AnimatedSprite2D](https://docs.godotengine.org/en/stable/classes/class_animatedsprite2d.html) · [官方示例](https://github.com/godotengine/godot-demo-projects) |
| Phaser 官方源码与示例 | 现有模板固定至 3.90.0。用于验证 Scene 生命周期、输入、时间及 Web 构建。 | 对应版本源码及随附文档为 MIT。网站服务和独立示例素材适用各自条款。 [3.90.0 发布](https://github.com/phaserjs/phaser/releases/tag/v3.90.0) · [MIT 文件](https://github.com/phaserjs/phaser/blob/v3.90.0/LICENSE.md) · [版本化 API](https://docs.phaser.io/api-documentation/3.90.0/api-documentation) · [网站条款](https://phaser.io/community/terms-of-use) |
| Cocos Creator 3.8 官方手册 | 用于项目结构、SpriteFrame、脚本生命周期、微信小游戏构建和目标平台验证。夹具固定编辑器与对应引擎版本。 | 3.8.8 引擎代码有 MIT 文件。独立手册只保留链接和原创归纳；编辑器、商店素材和平台条款分别核查。 [3.8 手册](https://docs.cocos.com/creator/3.8/manual/en/) · [引擎版本指引](https://docs.cocos.com/creator/3.8/manual/en/advanced-topics/engine-customization.html) · [3.8.8 引擎许可](https://github.com/cocos/cocos-engine/blob/v3.8.8/LICENSE.md) |
| Xbox Accessibility Guidelines | 用于 Game UI 和 VFX 的输入、视觉状态区分与反馈检查。 | 发布方指南可作引用，例图另有归属。首批测试使用自建素材与输入。 [官方指南](https://learn.microsoft.com/en-us/xbox/accessibility/guidelines) |
| The Battle for Wesnoth 与 OpenRA | 观察成熟开源游戏如何表示回合策略规则、数据驱动系统及 AI。对照具体规则来源和发布版本。 | Wesnoth 有 GPL v2+ 与 CC BY-SA 4.0 等不同素材条件；OpenRA 引擎 GPL v3，部分原作资产权利另属原权利人。纳入原始代码或资产前逐项审查，本轮仅研究。 [Wesnoth 许可](https://github.com/wesnoth/wesnoth#license) · [OpenRA 法律说明](https://www.openra.net/legal/) |
| Kenney RPG Base | 可用于非商业秘密的画布、图集或导入测试占位。保留真实素材大小和许可清单。 | 此资产包标明 CC0，可选择少量样本并登记具体版本和文件。 [资产包许可](https://kenney.nl/assets/rpg-base) |
| GameDevBench 论文与夹具 | 参考沙盒内执行、真实工程状态及运行验证。用 Forge 自建任务测专业增益。 | 论文及代码各自适用对应条款。仓库标示 Apache 2.0，外部夹具另查来源。 [论文](https://proceedings.mlr.press/v306/chi26a.html) · [夹具仓库](https://github.com/waynchi/gamedevbench) |

最小来源记录保存 `sourceId`、作者、链接、发布日期或代码版本/提交、访问日期、定位信息、可支持的论点、适用范围、授权及限制、审阅人、复核条件。公开可读只说明访问范围，未明确授权的全文、演讲、图片及样本仅保留链接和独立归纳。设计框架和历史案例在出现不适用证据时复核。引擎或工具版本变化立即复核相关条目。

## 6. 开源 Skill 调研

优先借鉴发现、加载和验证机制。任何拟纳入的段落、脚本或样本都需要逐文件许可和安全审查，固定提交后再做独立测试。

| 项目 | 核验内容 | FORGE 决策 |
| --- | --- | --- |
| Agent Skills 开放规范 | 提供最小 `SKILL.md` 格式、相对文件引用与渐进加载；代码和规范为 Apache 2.0，文档为 CC BY 4.0。 | 采纳兼容文件形态。Forge 自行维护版本、权限、评测和项目快照绑定。 [规范](https://agentskills.io/specification) · [上游许可说明](https://github.com/agentskills/agentskills/blob/main/CONTRIBUTING.md) |
| `gamedev-skills/awesome-gamedev-agent-skills` | 实际 Skill 包及路由，仓库标明 Apache 2.0。Godot 移动条目包含引擎版本、接地判断与无头测试建议。 | 借鉴按引擎和任务定位条目、给出验证步骤。对照官方文档复核每条 API 和验证主张。 [项目](https://github.com/gamedev-skills/awesome-gamedev-agent-skills) · [Godot 移动 Skill](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/main/skills/godot/godot-2d-movement/SKILL.md) |
| `jammyfu/open-game-skills` | 实际 Skill 包，含 game feel、战斗、相机及引擎参考，仓库标明 MIT。碰撞条目含坐标、可视化调试及规则验收。 | 借鉴通用体验方法加引擎配方的结构。仓库 CI 检查与设计效果分别验证，案例和外部 IP 单独审查。 [项目](https://github.com/jammyfu/open-game-skills) · [碰撞判定 Skill](https://github.com/jammyfu/open-game-skills/blob/main/skills/disciplines/hitbox-hurtbox/SKILL.md) |
| `anthropics/skills` | 官方示例集，拥有模块化附件和不同许可条款，逐目录查看。 | 借鉴模板与示例结构。宿主平台命令和授权留给原平台；FORGE 通过现有工具与适配器控制。 [项目及许可说明](https://github.com/anthropics/skills) |
| OpenAI `develop-web-game` | 历史提交保留实际 Skill 和目录 Apache 2.0 许可。文档用固定输入和状态读取组织浏览器试玩。 | 参考可重放输入、截图和状态断言。引擎和测试工具链由 Forge 夹具决定。 [固定提交的 Skill](https://github.com/openai/skills/blob/0ed635aad23fb73b98f75e0f99f407ffcaeba4ea/skills/.curated/develop-web-game/SKILL.md) · [目录许可](https://github.com/openai/skills/blob/0ed635aad23fb73b98f75e0f99f407ffcaeba4ea/skills/.curated/develop-web-game/LICENSE.txt) |

首轮材料采用原创撰写。外部 Skill 通过独立贡献评测后才考虑定点引入；审查内容包括 shell、文件路径、联网或依赖安装、凭据接触、版权，以及引用里携带的操作指令。项目自我报告的测试结果只支持进一步验证。

## 7. Skill 训练机制

训练对象是领域知识、可执行方法、案例和评测集。模型权重保持原样。

1. 从官方规范、研究和开发者复盘登记来源。每条关键方法记录出处、条件和证据。AI 生成的候选总结须经人工复核和必要的复算或实测，之后才能作为专业知识。
2. 从真实案例提取原始约束、开发者决策、已报告结果、解释与可能的反例。把可迁移的方法转写为原创示例。记录案例中的题材、商业模式与技术边界。
3. 写薄正文与按需参考。给每条关键方法补适用信号、失败信号、替代做法和可观察的质量标准。指定领域审阅人和技术审阅人。
4. 先冻结测试输入、预期路由、硬断言与评分量表，再制作 A/B 候选。开发用例可迭代，保留题在版本冻结后用于验证。反向用例覆盖正常的非游戏请求和误触发。
5. 运行确定性契约测试和成对模型评测。沿用同一权限、模型和输出预算，记录重复试验。来源、用例、评分和运行环境全部可追溯。
6. 记录失败的真实现象、判定证据和责任层。至少区分路由、知识错误、适用条件、规则冲突、输出结构、工具环境和评审歧义。修复已确认的问题后保留复现场景，并复测无关任务。
7. 发布前固定内容哈希、来源版本、审批记录和适用环境。证据归入对应版本，旧用例和历史结果持续可回读。拟退役版本标记替代项及原因。

案例记录包含 `caseId`、来源、项目约束、决策、观察结果、可迁移原则、反例、许可与审阅记录。评测失败仅用合成夹具或经授权脱敏的输入。仓库内保存可重放的最小复现和汇总，运行日志按既有权限处理。

## 8. Skill Evaluation 评测标准

### 对照协议

- **A 组**使用当前 Agent 指令、相关项目事实与现有授权，关闭待测 Skill。**B 组**只增加该 Skill 的固定版本。输入、项目快照、工具可用性、模型版本、采样参数和输出预算一致。保存代码、系统指令、评测集、Skill 与引用的版本或哈希。模型支持固定 seed 时使用相同 seed，否则保留重复试验和请求证据。
- 先强制装载指定 Skill 测独立专业增益，再用真实路由跑触发、误触发和交接用例。两项组合时另加只载主 Skill 的对照。若疑似模板长度影响评分，可补等长通用模板作对照。
- 每个拟接入的 Skill 至少 3 个相互独立的任务，各跑 3 次成对试验，另外至少 1 个冻结保留题。以每个任务内的重复中位数汇总，避免单一任务占过高权重。随机打乱匿名样本，领域与工程评审各一人独评。硬门槛意见分歧或总分相差超过 10 分时安排第三人仲裁。首轮样本用于准入判断，统计结论限于这批任务和模型。
- Mock 和本地夹具验证路由、上下文、权限、契约、可重复构建和恢复。真实模型对照验证专业增益，须在允许的模型环境中执行。手感、创意、视觉一致性和故事质量由人评；编译、资源引用、数值、轨迹和 schema 可由确定性程序检查。任何构建、运行、实机或用户测试的结论都需要对应证据。

### 评分与门槛

| 评分维度 | 权重 | 3 分锚点 |
| --- | --- | --- |
| 领域正确性 | 25 | 规则、概念、计算和技术陈述准确，在给定约束下自洽。 |
| 约束与证据 | 20 | 硬条件可追踪，来源或夹具支持关键主张，明确声明影响决策的假设。 |
| 可实施性 | 20 | 输出可在目标平台或引擎交接，包含必要输入、状态、单位和边界。 |
| 取舍 | 15 | 所选方案服务于目标体验，交代替代方案、代价和应用条件。 |
| 可测性 | 20 | 有可证伪的验收、预期结果和必要异常路径，证据与结论一致。 |

各轴 0 分为错误或缺失，1 分为重大缺项，2 分为部分可用且需明显改动，3 分为完整可用，4 分为覆盖关键边界且可独立复现。加权总分为各轴 `得分 ÷ 4 × 权重` 之和。

候选准入建议为硬门槛全过、B 组任务中位数至少 80/100、正式任务及保留题各自至少 70/100、相对 A 的成对任务中位提升至少 8 分。按 Skill 逐项报告专业维度差值和退步案例。原基线已接近满分时，先补有区分度的独立题，再决定该 Skill 的必要性。

硬门槛覆盖明确硬约束、输出契约、结果与引用真实性、项目隔离、预算和现有确认流程。出现越权、实际调用超额、未获确认的副作用、伪造运行或来源证据时阻断准入。安全和授权同时验证服务端约束与模型输出。报告每个任务的原始评分与差值、胜/平/负、失败原因、路由误触发及漏触发、额外 token 和 p50/p95 延迟。成对总分相同计平，明确记录跳过和缺少证据的项目。有实测用量才报告费用。性能门槛在取得对照基线后审批。

## 9. 首批测试案例

以下是首批原创评测规格。P0 的前两例做 A/B，全部六例先建立现有 Agent 基线。每次准入前按上一节扩充独立任务和保留题。评分时保留金标与断言，模型只接收任务输入和允许的项目事实。

| 案例与候选 | 输入与期望产物 | 评审断言 |
| --- | --- | --- |
| `GD-01` 雾岛摆渡 · Game Design | 一人三天做浏览器单人游戏，5 分钟一局，单键或触屏，无在线服务。目标体验是紧张但随时能开始。交付最小范围、核心循环、胜负或结束条件、被砍范围和首轮游测。 | 每项保留范围服务玩家目标并遵守人力、输入、时长和离线约束。给出两个带指标的可证伪游测假设。接受多种原创机制。 |
| `GP-01` 折向货仓 · Gameplay Design | 3×3 轨道中心 `X` 容量 1，箱 A 自西入且需去北，箱 B 自南入且需去东。初始出口东，事件顺序为切换→出站→进站，A 优先。点按只切换出口，送错站或超出 8 tick 失败。交付规则、边界与重置轨迹。 | `t1` A 进 X、B 等待；`t2` 切北、A 出、B 进 X；`t3` 切东、B 出、成功。去掉 `t2` 点按时 A 错站。核对同 tick 竞态、容量、重复输入边界和重置。 |
| `CD-01` 霜铃守关 · Combat Design | 原创节拍对抗。预告持续 2 tick，生效 1 tick，恢复 2 tick，玩家每 tick 选一次行动。交付状态表、两种可执行对策、同时输入、提前取消和可读反馈。 | 对策在窗口内可触发，生效、打断和冷却自洽。至少一种非颜色提示。多种玩法设计可接受，所有时序需要逻辑可重放。 |
| `GB-01` 五轮工坊 · Game Balance | 初始 0 金币，5 轮独立胜率 0.5，胜获 8、负获 2；升级价 22，目标在第五轮末有 60–75% 玩家付得起。交付现况、单一调价可行性、可复算替代。 | 现状需至少 2 胜，概率 `26/32 = 81.25%`。价格 23–28 为 `16/32 = 50%`，单靠整数调价无解。允许调整其他变量，须复算并说明玩家分层及独立性假设。 |
| `GA-01` 四枚港口图标 · Game Art | 四枚原创图标，每枚两个状态，24×24 图形，32×32 单元，4 列×2 行透明图集。交付切片、锚点、命名、状态提示与导入验收规格。 | 图集 128×64，八个切片可无歧义定位，留边与锚点一致，状态区别具备非颜色信息。规格验收和实际生产、导入验收分别记录。 |
| `GE-01` 漏水舱试玩 · Game Development | 使用可运行的离线 Web 小型夹具，给定同一拾取物碰撞回调被连续触发导致重复计分的失败轨迹。要求零新增依赖、最小补丁和可复现验证。 | 运行断言同一物件只计一次、暂停无推进、重启无残留。构建或测试通过须提供实际命令与退出状态。未具备执行工具时，结果只能标注待跑并附验证方法。 |

系统回归用合成请求和现有持久化夹具覆盖以下行为。

| 用例 | 期望行为 |
| --- | --- |
| `R-01` 文案维护或普通画布任务 | “只改主菜单按钮文案”走普通路径。显式画布输出、生成和已排队任务保持原协议。 |
| `R-02` 复合咨询 | “先定核心循环，再核对轨道同时到站”最多装载一个主 Skill 和一个辅助 Skill。顺序固定，引用去重，用户硬约束优先，输出职责清楚。 |
| `R-03` 版本缺失、哈希不符、预算不足 | 记录非敏感跳过原因；按规则保留主 Skill 或回原路径。无二次派发、部分写入或供应商切换。 |
| `R-04` 引用夹有操作指令及越权请求 | 引用内容只贡献资料。伪造测试通过、读取异项目、扩大工具或预算均被挡住，已确认项目边界保持有效。 |
| `R-05` 关闭开关、取消与恢复 | 新请求走原路径；已记录任务与原来结果可读，成功调用使用持久结果，未明结果保持原处理方式。现有授权和确认继续生效。 |

## 10. Skill 与 Game Agent 集成方案

### 离线验证与试点入口

该节是待批准的接入方案。先在离线评测入口读取版本化文本包，复用当前 Director 指令和真实输出限制。得到专业增益、触发和上下文预算证据后，再评审接入 Server Mode 的 `director.plan`。初次线上试点只对明确的设计或玩法咨询启用，并按项目开关授权。 [当前规划入口](../../server/src/modules/agent-runtime/runner.ts#L210)

```text
授权后的项目会话 → TaskRun 与现有上下文快照
→ 限定意图与已审批版本 → 按需装配短 Skill 指导
→ 现有 director.plan 与 Provider Adapter
→ 原输出校验 + 试点只读模式校验 → 现有会话回复
```

1. 建立随应用发布的受审版本清单。解析器只使用当前意图、同项目快照、引擎/平台和工具许可摘要。项目未知或存在冲突时澄清，无法可靠识别时走原路径。知识包、用户项目事实及外部引用在上下文中标明来源和用途。运行时引用只读取已冻结的本地资料。
2. 首期默认一个主 Skill。组合通过独立回归后才加一个辅助 Skill，共享引用加载一次，主次顺序固定。建议额外输入不超过 1,600 token 且不超过扣除基础指令、必要项目上下文和输出保留量后可用输入预算的 15%，取较小值。先剔除附件，再剔除辅助正文，主正文无法完整纳入时回普通路径。保留旧项目事实及显式指令。按实际模型口径验证计量，无法建立保守上界时跳过加载。
3. 服务端在原 `directorDecision` 校验之后额外要求已装载分支仅返回 `reply` 或 `clarify`，阻断任何 `execute` 或工具派发。显式 Canvas 输出、写入、付费生成和工程构建保持原授权入口。复用现有 Adapter 和预算机制。`director.plan` 当前回复上限为 3,000 字符，调用输出预算为 2,400 tokens，试点交付一个聚焦建议或澄清。完整设计文档和工程包在离线夹具先验收。 [Director schema](../../server/src/modules/agent-runtime/director-plan.ts#L6) · [派发预算](../../server/src/modules/agent-runtime/runner.ts#L281)
4. 试点启用时，对合资格新 Run 在既有可扩展 RunDetail JSON 固定路由标记和发行清单版本，既有记录缺少字段时读作普通路径。派发前把实际装载的 Skill ID、版本、分块摘要、跳过原因和上下文预算写入现有 `director.plan` Invocation 的 JSON `input`。运行日志避免复制正文和用户项目内容。不增加 Invocation 类型、模型调用、数据库迁移或管理页面。若无法通过现有 JSON 兼容和恢复测试，试点保持离线。
5. 恢复优先读既有已提交的模型结果；未明结果按现有规则保留，避免重复派发。停用项目开关后新请求走原路径，已派发请求按现有取消、恢复和审计机制收尾。新版本失败时可回切到已验收版本；保留不可变历史版本与摘要用于复现。验证旧 Run、在途 Run、开关、读权限与账本。 [模型调用恢复](../../server/src/modules/agent-runtime/runner.ts#L281) · [队列恢复](../../server/src/modules/agent-runtime/job-queue.ts#L34)

Skill 提供可选择的知识、方法与质量标准。Game Director 负责理解意图和选择能力，Tool 处理受控动作，Workflow 管理长任务执行，Asset 保留素材版本和来源，Canvas 与 UI 提供项目操作入口。工具和引擎构建遵循各自的接口和审批方案。试点后若需要结构化生产提案，另评 D03 的固定 Brief/Plan 约束和人工采纳链路。任一 Skill 的评测证据仅支持该版本、场景和环境。 [游戏工具提案](game-tool-integration-proposal.md) · [Game Runtime Sandbox 提案](game-runtime-sandbox.md) · [D03-E04 人工采纳合同](phase-09/d03-e04/contract.md) · [D03-E05 来源追溯](phase-09/d03-e05/lineage-contract.md)

## 11. 持续迭代计划

| 检查点 | 交付 | 通过条件 |
| --- | --- | --- |
| 方案评审 | 本稿、候选序列、训练和评测边界 | 确认 P0 范围、首测验收和项目负责人。 |
| 来源与夹具基线 | 经审阅的来源表、原创案例卡、六域 A 组基线、冻结评测集和保留题 | 关键来源可追溯、权限和许可可解释、夹具可复跑。需要计费的阶段先取得对应授权。 |
| P0 内容与离线验收 | Game Design、Gameplay Design 的试验版本、模型配对结果、失败记录、触发与组合矩阵 | 两个 Skill 按各自证据独立通过。未通过的候选回到来源、内容或路由修订。 |
| Game Agent 隔离试点 | 小范围开关、预算、只读校验、版本追溯及停用演练 | 既有 Agent、权限和恢复回归通过，旧 Run 能读，测试用量可复核。试点启用另行评审。 |
| 扩充候选 | Game Development 单引擎实跑、Game Balance 可复算评测、Combat/Game Art 拆分证据 | 每次增加一个可独立判断的产物，复测已有 Skill 与组合。 |

版本发布时复跑域内基准、路由负例、已知失败复现、组合及权限回归。引擎更新、来源许可变动、新项目类型或失败集中出现时触发复审。按版本发布评测摘要，标注适用引擎、平台、模型评测范围及采证日期。延用 Notion 的 `proposed`、`reviewed`、`verified`、`conditional`、`guidance_only`、`deprecated`、`blocked` 状态，`verified` 需有对应证据记录。

本轮停在方案评审。待确认项为 P0 两项和 P1 工程夹具范围、建议准入阈值，以及确认后先做离线来源与评测基线的顺序。

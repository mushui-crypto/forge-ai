# 首批 Game Skills 来源登记

来源快照 `forge-game-sources@0.1.0` · 2026-11-20 · Codex 逐条核对所列原文。收录范围为 Game Design、Gameplay Design 与 Phaser 3.90.0 夹具。专业适用性仍由离线评测和后续人评验证。

| 使用范围 | 来源 ID |
| --- | --- |
| Game Design | [MDA-2004](#mda-2004)、[OFFWORLD-GDC-2017](#offworld-gdc-2017)、[MIT-PLAYTEST-2010](#mit-playtest-2010) |
| Gameplay Design | [MDA-2004](#mda-2004)、[CELESTE-FORGIVENESS-2020](#celeste-forgiveness-2020)、[CELESTE-GDC-2017](#celeste-gdc-2017) |
| Phaser 工程夹具 | [PHASER-3.90.0](#phaser-3900) |

## MDA-2004

Robin Hunicke、Marc LeBlanc、Robert Zubek，2004 年 AAAI Workshop 技术报告 WS-04-04。定位原论文第 2 页 *MDA in Detail* 与 *MDA as Lens*。 [AAAI 论文条目](https://aaai.org/papers/ws04-04-001-mda-a-formal-approach-to-game-design-and-game-research/) · [原文 PDF](https://www.cs.northwestern.edu/~hunicke/MDA.pdf#page=2)

- **来源支持**。可从规则推导运行时行为和目标体验，也可从目标体验回推希望观察到的行为及需要修改的规则。
- **FORGE 用法**。把「目标体验 → 预期玩家行为 → 机制 → 游测观察」写成可检验的判断链，让放弃某项机制的理由能回到核心体验。体验结论需要玩家证据。
- **使用边界**。这是设计分析框架，适用性随玩家群体、上下文和规则组合变化。报告未见可再分发授权，本快照保留链接和原创归纳。若需纳入原图、全文或长引文，先复核许可。

## OFFWORLD-GDC-2017

Soren Johnson（Mohawk Games），GDC 2017 开发复盘。演讲页核对了目标与复盘范围，具体取舍核对作者 2016-04-15 开发笔记 *Unit Selection*，定位至货运与探索段。 [GDC 场次](https://www.gdcvault.com/play/1024297/-Offworld-Trading-Company-An) · [开发笔记](https://www.designer-notes.com/otc-designer-notes-1-unit-selection/)

- **项目约束**。目标是保留实时策略的宏观判断与经济竞争，减少对操作速度的依赖。早期原型仍保留手动货运路线和单位选择，货运操作占用了可投入市场判断的时间。
- **取舍与观察**。团队改成自动货运，并保留提前发送或为指定建筑补给的手段。作者观察到玩家有更多时间看市场和其他玩家。手动绕行的决策也随之消失。该观察来自开发者，来源未提供定量效果或独立样本。
- **FORGE 用法**。每次砍范围，写明为哪个核心决策腾出空间、失去什么，以及被移除的关键决策是否要用更轻的交互保留。若目标体验依赖路线规划，保留路线操作同样有理由。
- **使用边界**。此复盘涉及经济向实时策略原型。本快照保留来源链接与原创归纳，未见演讲、文章、原作关卡或素材可再分发许可。拟引用原文、画面或复用玩法组合时先重新审查。

## MIT-PLAYTEST-2010

Sara Verrilli，MIT OpenCourseWare CMS.608 Game Design，2010 年秋季课，Lecture 4 *Prototyping*。定位讲稿中 *what are you testing* 段，涵盖目标参与者、观察问题和所需数据。 [官方讲稿](https://ocw.mit.edu/courses/cms-608-game-design-fall-2010/mitcms_608f10lec04_transcript.pdf) · [MIT OCW 条款](https://ocw.mit.edu/pages/privacy-and-terms-of-use/)

- **来源支持**。事先确定要回答的问题、需要观察的行为、目标参与者和记录方式。按目标玩家招募，并避免用团队成员的熟悉程度替代新手证据。
- **FORGE 用法**。把首次交互、规则理解与目标体验拆成不同验证问题。每条写清观察信号、最小试玩场景、会推翻假设的结果与下一步决策。具体指标及门槛由当前项目设定。
- **使用边界**。讲稿主要讨论面向玩家的焦点测试，单人和多人场景需要调整。MIT OCW 通用许可为 CC BY-NC-SA 4.0，本快照仅链接和独立归纳。对录音、讲稿、课件或其改编再分发需逐件复核。

## CELESTE-FORGIVENESS-2020

Maddy Thorson，设计者机制文章 *Celeste & Forgiveness*。2020-03-12 首发为短帖，2022-04-25 转存文章，现由作者个人站归档。定位 §1 *Coyote Time*、§2 *Jump Buffering* 与作者结语。 [作者归档](https://maddymakesgames.com/articles/celeste_and_forgiveness/index.html) · [原始日期说明](https://maddythorson.medium.com/celeste-forgiveness-31e4a40399f1)

- **项目约束与取舍**。在高精度平台跳跃中，短暂放宽离地之后与落地之前的输入时机，避免小幅时序偏差抹掉玩家的有效意图。作者将这种适度宽容视为实际手感的一部分，文章未提供对照实验或通用窗口长度。
- **FORGE 用法**。遇到输入缓冲、延迟处理或容错边界时，在规格中写清开始、结束、消费及清除条件。正反轨迹覆盖窗口内、边界点、窗口外和连续输入。是否启用容错以及长度由当前玩法、设备和试玩结果决定。边界与轨迹要求是 FORGE 从案例整理的工程做法。
- **使用边界**。按键容错适用于明确意图且临界失败代价过高的场景。精确节奏和竞争公平性可能要求更严的窗口，需具体评估。文章及动图未见再分发授权，此处保留链接和原创归纳。

## CELESTE-GDC-2017

Maddy Thorson，GDC 2017 *Level Design Workshop: Designing Celeste*。定位公布的 *Overview* 段。本轮核实公开摘要。 [GDC 场次](https://www.gdcvault.com/play/1024307/Level-Design-Workshop-Designing-Celeste)

- **来源支持**。讲座讨论 2D 平台关卡单元的制作、区域地图编排，以及如何把叙事穿插进游戏世界。关卡局部运动规则和跨关卡的体验编排属于不同尺度的工作。
- **FORGE 用法**。以该场次作为后续关卡方法取证的入口。教学、挑战的具体排序与结果需要回到视频或其他一手材料核验。首批 Gameplay Skill 使用已核验的输入边界案例。
- **使用边界**。本快照只登记公开摘要中的事实。录屏、关卡图和具体演讲内容另核许可与定位。

## PHASER-3.90.0

Richard Davey 与 Phaser Studio Inc.，`v3.90.0`，2025-05-23，发布页标示提交 `a996562`。使用同版本 API 的 `World.addOverlap()`、`World.pause()`、`ScenePlugin.restart()` 和 `ScenePlugin.pause()`。 [发布标签](https://github.com/phaserjs/phaser/releases/tag/v3.90.0) · [Arcade World](https://docs.phaser.io/api-documentation/3.90.0/class/physics-arcade-world) · [ScenePlugin](https://docs.phaser.io/api-documentation/3.90.0/class/scenes-sceneplugin)

- **版本化行为**。Arcade World 的重叠检测随物理更新触发。同一对象持续重叠可能多次触发回调。世界暂停时停止自动更新与重叠检测，业务代码仍可能显式调用检查。场景暂停和重启由 Scene Manager 在后续更新处理。
- **FORGE 用法**。夹具以实际构建、一次性计分、暂停时业务状态冻结和重启后状态复位作为独立断言。计分幂等、业务计时、清理旧会话状态均是夹具的业务契约。判定效果以夹具实际运行证据为准。
- **使用边界**。固定源码与随附文档适用 MIT，分发时保留版权与许可声明。在线网站及独立示例素材的使用依各自条款。变更引擎版本、渲染配置或浏览器时重跑相关验证。 [版本许可](https://github.com/phaserjs/phaser/blob/v3.90.0/LICENSE.md) · [网站条款](https://phaser.io/community/terms-of-use)

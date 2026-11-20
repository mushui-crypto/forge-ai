# Game Skills 首轮离线验证报告

2026-11-20 · FORGE AI

两个 0.1.0 候选均未通过本轮只读输出硬门槛，保留 `guidance_only`。本机 Qwen2.5-1.5B 生成了 **24 对 A/B 样本及 4 次单独基线，共 52 次**。Phaser 3.90.0 夹具通过正反对照。双人匿名专业评分仍待完成，当前结果无法判断 Skill 的专业增益。

## 冻结材料

先冻结来源、测试输入、评分材料与 A 组运行配置，再编写两个 0.1.0 候选。A 组独立按冻结配置生成，B 组仅在对应题目叠加一个 Skill 正文。两个候选均为 `guidance_only`。 [来源登记](references/source-register.md) · [评测协议](evals/protocol.json) · [Game Design](skills/game-design/SKILL.md) · [Gameplay Design](skills/gameplay-design/SKILL.md)

| 证据 | 版本及 SHA-256 |
| --- | --- |
| 项目基线 | 工作树基于 `69751969bdfabb736316aef798ba32102e3fdcc5`，用现行 Director 纯函数及 3,000 字符回复边界。本轮更改位于 `skill-training/`。 |
| 知识来源 | `forge-game-sources@0.1.0` · `1012efca248792f84c652980b6051d38febf302e526d6946488dabc6828e877a` |
| 评测集 | `1.0.0` · 清单 `629eaf9c69340208f00d042448e722f357caf619b0c4723edf586dee80cb0954`。含 10 道公开题、2 道保留题。5 条系统回归为未来接入的测试规格。 |
| A 组输入配置 | `7b44632323c60130295e08293f7b69f513af37deb215bd19f37a29c781137e8d`。温度 0.35，top-p 0.9，最大输出 2,400 token，种子 2901、2902、2903。 |
| Game Design 0.1.0 | 正文 `2e3499a35506dda8a02513f868a2fa8156577646eba3ac7069dbf115a525f087` |
| Gameplay Design 0.1.0 | 正文 `389639adbdc9282f98b14f3ad81ab20fe65db7a50bc68bffef30a12d46fa0ef6` |
| 本地模型 | Qwen2.5-1.5B-Instruct Q4_K_M · `6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e`。`node-llama-cpp@3.22.3`、Apple Silicon Metal、单一回环进程。 [上游权重及 SHA-256](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/blob/main/qwen2.5-1.5b-instruct-q4_k_m.gguf) |

## 本机模型结果

通过指符合既有 Director 输出结构，且为 `reply` 或 `clarify`、`steps` 为空。下表的两个 P0 都包含 3 道公开题和 1 道保留题，每题 3 个种子。其余领域仅各跑一次 A 组。52 次推理均返回本机 HTTP 响应，服务从未派发工具。

| 范围 | A 组只读契约通过 | B 组只读契约通过 | B 组额外提示 token | A → B 延迟 p50 / p95 |
| --- | --- | --- | --- | --- |
| Game Design | 2/12 | 1/12 | +842 | 18.17 / 38.30 秒 → 26.83 / 39.37 秒 |
| Gameplay Design | 0/12 | 0/12 | +748 | 21.53 / 41.00 秒 → 43.02 / 83.37 秒 |
| Combat、Balance、Art、Development | 0/4 | 未安排 | — | — |

延迟为三并行本机请求的端到端时间，p50 和 p95 取最近秩。Token 来自本机模型 tokenizer 对消息正文的计数，未计聊天封装。B 组 23 个契约失败分别为 10 个 `execute`、6 个只读模式携带 `steps`、7 个无法解析的 JSON。A 组 26 个失败分别为 10、10、6。A 组的两个有效结果及 B 组的唯一有效结果均为 `clarify`。

- **Game Design**。`GD-03` 的有效 B 样本把用户要求的改版范围、优先假设和验收决策原样问回去，未形成简报。该样本说明只读契约通过与可交付性需要分别判断。
- **Gameplay Design**。`GP-01` 的三个 B 样本都触及 2,400 token 上限，结果未形成完整 JSON，无法使用冻结轨迹验收它们。纯规则金标的通过证据见下节。

两个版本的五轴得分和配对提升暂记 `not-run`，因此没有 80 分中位值、各题 70 分或 +8 分增益的结论。本机小模型的 A 组只读输出也不稳定。结果适用于该模型、版本和实验配置。

原始证据保存在本地忽略目录 `skill-training/.cache/offline-2026-11-20/`。已生成 52 条随机打乱的 `review-samples.json`，分组键另存。`run-a.json` SHA-256 为 `664a648ba9ade6fcab425c103d8baa755e168fbbbc369c45b3bf445b5b8d74dc`，`run-b.json` 为 `08cf712fde0c03d3d3c51dc8e1e3e4cca6ed77e339fef5f71362ef3e9900c835`。

## 确定性证据

| 核查 | 结果 |
| --- | --- |
| 冻结及 Skill 校验 | 6 份评测 JSON 的哈希、12 个输入及编码校验通过。两包的名称、版本、来源哈希、引用 ID、附件及正文哈希通过。评分数据与保留题答案仅留在评审输入。 |
| 题目金标 | Node 断言 2/2 通过。GP-01 的正常与错站轨迹均可复推。GB-01 原规则 `26/32 = 81.25%`，价格跳点后 `16/32 = 50%`，确认只调整数价格无法达到目标区间。 [金标复核](evals/verify-anchors.test.mjs) |
| GE-01 Phaser 3.90.0 | 锁文件离线安装及 Vite 构建成功。种子共 9 项断言，7 项通过、2 项预期失败，Node 和 Chrome 分别复现重复拾取导致 `2 ≠ 1`。临时修正副本同锁构建，9 项全部通过。保留原始失败种子用于评测。Vite 提示 Phaser bundle 超过默认 500 kB 提示线。 [复跑命令](fixtures/phaser-3.90.0/README.md) |
| 项目现有回归 | 当前工作树类型检查、Lint、生产构建通过。五个既有 Agent 定向测试脚本合计 15 通过、0 失败、0 跳过。业务 PostgreSQL 全量和正式 Provider 路径未复跑。 |

## 待验证项

- 先用全新合成提示预检本地模型的只读结构输出和任务作答能力，再用相同门槛重跑 A/B。两名独立评审使用随机匿名样本及冻结的五轴量表，核对候选和保留题的分数、增益和硬门槛。有硬门槛分歧或总分相差超过 10 时进行第三方仲裁。
- 真实目标环境的模型表现、实际提示预算上限、组合冲突和 R-01 至 R-05 仍需独立验证。早期试点接入需要自己的路由、授权、预算、取消与恢复证据。
- Game Development 暂为工程夹具。待使用执行副本实测候选能否诊断并修复，保留构建、运行和验证证据。Combat Design、Game Balance、Game Art 在本轮只采集探索性 A 组文本与可用题目断言。

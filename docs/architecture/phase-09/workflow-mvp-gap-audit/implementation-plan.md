# W01～W03 实施提案

状态为 **Proposed**。独立验收后另行批准开发，真实模型调用单独授权。

| 阶段 | 最小改动 | 验收 |
| --- | --- | --- |
| **W01 · 画布与 Workflow 执行** | 补无项目账号的直接 Canvas 入口，复用现有 Project/Canvas 服务和草稿保存。给普通画布提供可保存、可重新打开的最小 Text Definition 与绑定入口。执行复用 revision preflight、手动 Run、同键核对和历史选择。 | 新注册合成账号在桌面和 390px 一次操作进入空画布，无需创建 Project 或 Asset。编辑 → 保存 → 刷新一致。键盘可完成建图、连线、预检、运行，按钮和状态清晰。双击、断网、错 revision、撤权分别断言只派发一次或零次。 |
| **W02 · Text 真实入口与 Image 接入评估** | 用现有 registry、TokenBox adapter 和 Worker 的 Text 能力接普通画布，按允许项目展示服务端配置的模型和 UTF-8 输入上限。保留现有开关、权限、超时、次数和并发门禁。Image 先做零费用验证，明确 prompt-only executor、参考图 Fixture、对象读写和真实启用的边界。 | 同一合成画布同一 Run 追踪 Canvas → Definition Revision → TaskRun / NodeRun / Attempt / Invocation → Output。先用可计数替身，断言非授权和禁用零次，结果未知重启仍不再派发。单次真实 Text 等另行批准后使用同一入口验收。 |
| **W03 · 结果与手动资产化** | 在画布 Run 历史中复用正式输出读取显示文本正文与候选。用已有资产保存入口消费同一 Output ID；仅在确有导航断点时增加就地动作或定向链接。图片历史用隔离 Fixture 补证，继续保留 Image Promotion 门禁。 | 同一用例确认生成后零资产、刷新仍选中原 Run、历史候选仍可读。手动保存后核对 UTF-8 字节及固定 Version，追加版本后旧 Version 仍可读。断网只重读，API 重启由持久记录恢复，Worker 中断后 unknown 不重派，缺对象给出错误。 |

下一最小 PR 建议先交付 **已有可写项目中的普通画布 Text 纵切（P0-2 + P0-3）**，用已有账号和空画布验证从建图、点击 Run 到同 Run 正文及刷新。改动集中在 `CanvasWorkflowAuthoring.tsx`、`business-router.ts`、`CanvasExecutionPanel.tsx`，尽量复用模板和执行控制器。随后用独立小 PR 补新账号直接进入画布（P0-1）。这条纵切的 Fixture 通过后仍需批准单次真实 Text，且完整 MVP 仍需 P0-1。

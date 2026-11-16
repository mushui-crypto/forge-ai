# Workflow MVP 缺口

> 下方 Image Promotion 的 Blocked 记录属于本次缺口审查快照。当前开发、功能联调和正式发布状态见 [Phase 09 状态](../README.md#2026-11-17image-promotion-当前状态)。

## P0 · Text-only 阻断（3 项）

| 缺口 | 最小修复范围 | 规模 |
| --- | --- | --- |
| **P0-1 · 新账号无项目时到不了画布。** 登录进入 Projects，项目为空时 `path` 为空且 Canvas 只能通过项目 URL 创建。 | 在普通创作入口提供直接打开画布。建议先验证复用现有创建 Project/Canvas 与成员授权，在后台幂等准备用户拥有的项目容器。产品确认容器命名和可见性，无需让用户先操作项目或资产。 `ServerModeWorkspace.tsx`、现有项目和画布 API。 | M |
| **P0-2 · 普通画布缺少能直接建立可执行 Text 图并进入受控真实 Run 的路径。** Canvas authoring 仅允许 D01 图片 Fixture，项目表单开的是项目级模板 Run。通用管理页可手工组装并回画布绑定已启用 manifest，缺少常规画布创建入口与同路径真实验收。 | 在画布提供最小 Text 工作流创建和绑定，复用 v2 Definition、项目能力、指令字节校验和现有 Canvas 启动控制器。受控项目使用已有 Text executor。所有启动保留单一手动意图键、服务端权限和 unknown 暂停。 `CanvasWorkflowAuthoring.tsx`、`business-router.ts`，必要时现有 `text-template.ts` 和绑定逻辑。 | M |
| **P0-3 · 画布缺少正式 Text Output 结果视图。** 文本运行可读节点 JSON，图片 sink 和预览拒绝文本，常规创作路径无法在该 Run 的 Output 上回读正文及候选。 | 在 `CanvasExecutionPanel.tsx` 按所选 Run / NodeRun 读已提交 Output 列表及正文，复用历史和分页、显示读取失败与重读。先交付同 Run 的用户可读文本结果，若产品要求物理文本 sink，再为已有 sink 合同增量补文本形态。无需为最小结果视图实现自动写回图层。 | M |

## P1 · Image Workflow

- **P1-1 · 普通画布不能创建运行 Image 输出图。** 服务端有受控 prompt-only Image executor，D01 提示词加参考图和 sink 的装配只存在于 Fixture。先核对参考图验证、只读固定身份、对象提交及门禁；启用生产等价图和实际调用待单独授权。M。
- **P1-2 · 普通画布缺少从 Image Run 稳定进入正式候选历史的结果入口。** D01 投影预览依赖已装配 sink，项目 Output Card 已可读取固定候选。复用同 Run 输出读路径与卡片入口，显示对象读不到和写回失败，写回重试不触发生成。M。
- **Image Promotion · Blocked。** 现有媒体验证和权限路径继续生效。生产资格及开通属于独立审批，不作为 P0。

## P2 · 延后

- 若产品要求在画布就地保存，从同一已提交 Text Output 复用现有 Text Promotion 控件或深链接到已定位的结果。已有项目级显式保存和固定版本读取路径，先沿用。S。
- 通用节点复制、通用物理 Text sink 和可编辑的高级模型参数可按实需延后。保留配置允许的单一文本模型和基本校验。
- 高级编排、批量生成、Agent 自主执行、Production Plan、V01-A/B/C、V02～V07、统一预算/供应商账单、生产部署、复杂灾备和容量优化不进入本次 MVP 执行建议。

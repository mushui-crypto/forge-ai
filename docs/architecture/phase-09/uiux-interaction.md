# P09｜混合画布 UI/UX 交互方案

状态：工作台增量方案，不是重做版式。延续 `CanvasWorkspace.tsx`、当前 Industrial Creative 风格、shadcn/Radix 基础控件和已验收交互。

## 布局建议

- **顶部**：当前 Project / Canvas 名称、Free / Workflow 切换、保存状态、撤销/重做、Run。若还没选 Workflow Definition，Run 提供选择/新建步骤，不在画布内暗自创建第二份定义。
- **左侧**：tabs 切换 Assets、AI Models、Processing Tools、Templates。列表可搜索、展示 capability/status；资产用缩略图与媒体标识，planned 节点禁用拖入或明确标为规划。拖入创建新 CanvasObject 或 workflow node binding，始终提供 Esc/键盘菜单替代拖放。
- **中央**：延续无限平移/缩放、坐标尺、自由素材布局。Workflow mode 增加端口、兼容连线、选择/错误态；edge overlay 位于同 world transform 下，数据流箭头朝向清晰。Asset Node 保留 thumbnail 与版本 badge，不全部改成流程矩形。
- **右侧 Inspector**：延续现有面板切换。选中普通 CanvasObject 显示位置、来源与 AssetVersion；选中 Workflow Node 显示 manifest、参数、端口、输入/输出 refs、执行状态。Secret 参数不可展示/编辑。未选中回到项目/画布上下文。
- **底部 Execution Panel**：可展开/折叠，不挤压画布默认空间。包含 current run、目标范围、节点队列、日志、错误、result preview、retry/resume；默认只显示摘要，完整信息可打开。

## 交互规则

1. Free Canvas 拖放 Asset = 新的 CanvasObject 引用 `{assetId,versionId}`；固定默认 `currentVersionId` 的值在拖入时即解析。它不自动连到 Workflow，也不执行。
2. Workflow mode 打开已有 Definition revision。拖入 Asset 会放置 Asset Node；拖入模型/tool manifest 创建 WorkflowNode。节点布局与 Definition edge/state 保存在各自负责人中。
3. 创建连接从 output port 拖至 input port，预显示 compatibility result；落下后由 Workflow Service validator 再校验。拒绝时说明 source/target type 冲突、缺失端口/环路，不仅改变颜色。
4. `data` edge 显示实线箭头；`dependency` 可用细实线/无数据 badge；`reference` 用虚线并带 reference 图标，不参加执行 gate。具体 token 可沿现有 cyan/orange/violet 规范验收。
5. Run 点击先选 scope (`All`, `Node + dependencies`, `Single node`)；确认会执行的节点数、固定输入 versions 与真实 Provider cost hint。没有输入则停在验证结果，不能先入队再失败。
6. Node status 用图标+文字（queued/running/waiting/succeeded/failed/cancelled），保留色觉无障碍；状态动画只在运行节点局部，`prefers-reduced-motion` 降级。
7. Keyboard：Tab 聚焦节点/端口，Enter/Space 选择，快捷键由可见 help 呈现，Esc 取消连线/对话框；方向键移动时可有 1px/10px 规则。工具tips/按钮具 label 与 focus ring。
8. 窄屏时左右栏互斥 overlay，底部执行面板变独立 sheet；不要让 Inspector 与浮动对象工具栏抢同一区域。Canvas gesture 根据 pointer device，支持滚轮/触控板和手掌平移已有规则。

## 保存、反馈与空状态

- 明确显示 local/server、Pending/Saving/Saved/Conflict/Error；运行禁用仅限无效定义/无权限，不用虚假进度。
- 连线/参数保存失败后保留草稿，展示冲突 revision 和恢复入口；退出前不静默丢弃。
- 空自由画布提示“从资源或文本开始”，空 Workflow 提示“选择模板/添加节点”；无需重复说明整个产品目标。
- 执行日志不要直接输出 Provider secret、原始授权 header 或大段用户私密内容。

## 视觉和实现约束

延续 Graphite `#0B0F14`, Carbon `#141B22`, Orange `#F08A3C`, Cyan `#39C6D6`, Violet `#9476F6`；颜色 token 与现有实际值在 UI acceptance 时对照，不在 P09 用全局覆盖偷偷统一。优先现有 shadcn button/select/dialog primitives，不引入无收益依赖。保持 grid 低干扰与画布留白，Node type 用 icon/port badge 辅助说明，发光效果克制。

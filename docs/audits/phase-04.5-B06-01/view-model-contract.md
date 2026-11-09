# ViewModel / Adapter 契约

`src/presentation/view-models.ts` 将 Project、Canvas、Asset Specification/Version、TaskRun、WorkflowExecution、Review 和 Export 投影为显示对象。Canvas 坐标、引用及资产版本数组复制后返回，避免展示层修改原对象。Export 投影明确 `fileAvailable:false`，不伪造构建文件。`projectCommand` 将项目表单转换为 Service 输入，不分配实体 ID。

`resultState` 表达 loading、empty、success、error；业务异常采用 ContractError code，而不是用文案判定。其余表单命令、Canvas 完整内容、上下文快照和审批操作仍需对应页面接线时补充 Adapter。现有页面仍自行使用旧类型，本阶段没有声称 UI 已全面与领域结构解耦。

# Context Management 报告

- 模型上下文来自任务不可变创建快照：Project、Project Context、已选择的 AssetVersion 与 Specification。
- 当前项目 Canvas 文档 ID/revision 会作为紧凑索引加入规划上下文，便于模型选择合法画布目标。
- 输入限制为约 4,000 字符 JSON 上下文；用户意图由 Gateway 另行限制为 12,000 字符。历史 TaskRun 日志不会整体拼入模型请求。
- Tool 自己重新读取项目数据，模型输出的项目 ID 不参与授权。
- 当前没有额外的对话历史压缩/摘要缓存；每个规划请求只发送本任务必要上下文。

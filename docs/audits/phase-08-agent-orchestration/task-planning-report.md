# Task Planning 报告

- TokenBox 返回 goal 和 2–6 个步骤；每步含标题、Tool 名、参数、依赖、预期输出和完成条件。
- Gateway 使用 strict JSON Schema。计划参数遵循严格 JSON 字符串/对象边界，随后本地解析并使用 Tool Registry 的逐工具规则进行校验；依赖只能指向先前步骤。
- 下一步决策 Schema 只允许依赖满足的候选索引。由于 TokenBox strict schema 不接受 `additionalProperties:true`，Agent 使用固定字段、null 占位结构；根据选择的 Tool 规范化后再次执行逐 Tool 校验。
- 模型参数不直接送入服务；Tool Registry 使用当前项目作用域和正式 Service API。
- 真实 Chrome 计划 Request `d42b74f5-76f9-4231-8931-08010c46d695` 返回两步只读计划，534 input / 495 output / 1,029 total tokens，计划通过本地校验。
- 真实决策 Request `61d9c62c-b9ce-4226-84bd-43d9dd948fc5` 收到 `project_context.get` 的实际结果后选择步骤 2 `asset.list`，返回空参数对象；795 input / 150 output / 945 total tokens。
- 两次请求均无供应商费用字段；不推算费用。

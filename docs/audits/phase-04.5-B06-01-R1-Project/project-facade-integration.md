# Project Facade 与并发规则

ProjectProvider 通过 Facade 的 `project.list/get/create/updateDetails` 访问数据，不直接访问 Repository 或 IndexedDB；项目卡数量使用 `asset.list`。ProjectService 分配实体 ID；UI 生成的 UUID 只用作稳定幂等请求键。相同表单重试沿用原键，不同输入生成新键，同步 ref 阻止双击同时提交。

`updateDetails` 是为本阶段明确要求的改名和上下文共同保存增加的 Service 命令，未改 Project 存储字段或引入 Archive。它验证项目、当前 revision、actor 和输入，准备项目级 Journal，原子提交 Project/Context/CommandReceipt，之后完成 Journal。中断后恢复分发器以同一 operationId 和收据重放；测试验证同键相同输入和不同输入、过期 revision、提交后中断与重开恢复。

`src/presentation/project.ts` 将 Service 详情转换成 ProjectView；保留非 UI constraints，封面与参考图仅接受安全的本地 `/assets/` 路径。项目类型与规范使用明确命名空间的 constraint 字符串，避免凭名称映射 ID；这一表达方式是当前冻结模型的适配，后续改变格式需版本化处理。

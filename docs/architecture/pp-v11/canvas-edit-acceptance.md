# Production Plan V1.2 · Canvas Editing

本次基于生产提交 566d9e5。测试使用浏览器隔离用户、项目和临时 PostgreSQL 数据库。

## 已通过

- Chrome 使用真实指针框选两张阶段卡片，统一确认删除后按一次撤销恢复。删除后用旧草稿版本调用 Agent 共用的规划写入入口返回 409。
- 通过任务卡菜单删除单项任务并撤销，通过数据库读取对比任务数量。
- Chrome 混合框选文本、规划主卡以及展开和折叠的阶段。一次确认删除，Cmd+Z 恢复原文本 ID 和完整草稿，Cmd+Shift+Z 重做后刷新，画布查询仍返回删除结果。
- 通过同一画布 PATCH 事务注入普通对象顺序校验失败，验证删除和撤销双方均回滚。归档后规划详情和发布修订仍可读，发布修订与归档前逐字段一致，草稿写入返回 404。
- 类型检查、Lint 和生产构建通过。
- 制作规划、Output Card、普通画布与吸附专项共 9 项，8 通过，1 项需要额外 Phase B 专用数据库而跳过。

- Linux 专项 33 项通过，含媒体安全、图片生成、Workflow Output Phase B 和正式 Batch。

## 发布限制

迁移 049 添加可空的 archived_at。历史读取继续使用原规划和修订 ID。迁移后的旧行默认可见。旧服务代码没有归档过滤，产生归档数据后切回原始 V1.1 会让这些规划重新出现在可编辑路径。V1.2 发布前仍需准备包含归档读取与写入守卫的回滚版本，并执行版本切换演练。

完整回归统计及已归档执行成果专项验收待补。复现 Chrome 门禁时，为 FORGE_CANVAS_HISTORY_FIXTURE_DATABASE 指定空的本地 forge_canvas_history_ 十六进制后缀测试库，并运行 node --experimental-strip-types scripts/pp-v12-canvas-edit-browser.mjs。

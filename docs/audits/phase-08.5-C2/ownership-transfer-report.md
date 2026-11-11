# 所有权转让报告

- Project 创建与首条 Owner Membership 在一个 PostgreSQL 事务内提交。
- Owner 转让在单事务中锁定 Project 行，锁定当前 Owner 和目标 Membership，降级旧 Owner 为 Admin、升级目标为 Owner，并插入 `project_ownership_transfers` 事件。
- partial unique index 保证一个 Project 最多一个活跃 Owner。并发请求在 Project 行锁后重新查验发起者 Owner Membership；并发竞争不会生成两个 Owner。
- 事务中途失败会回滚角色变更和历史事件；集成测试用临时数据库触发器模拟历史写入失败，核对角色与历史计数未变。
- 唯一 Owner 的成员删除和主动退出均拒绝。转让 UI 提交前显示确认。
- 006 将 Owner 转让历史 FK 设为 `ON DELETE RESTRICT`，避免 Project 硬删除时丢失历史。

## 尚未实现

Owner 可删除当前拥有且未发生过转让的项目。删除在事务中锁定 Project 并核实活跃 Owner；Membership、Invitation 与项目资源按现有 Project 外键级联清理。已有转让历史时返回 409，数据库 FK 同时阻止历史丢失。归档 API 尚未实现，已转让项目需等待后续归档/生命周期策略。Project 表目前没有独立 `ownerId` 字段；C2 的权威 Owner 是 `project_memberships`，没有仅更新一个 owner 字段的路径。

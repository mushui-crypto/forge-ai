# W02 草稿归属决策

基线 `048eb3db42361d49363e9e763da001324a59ac9f`。PR #24 已合并，PR 与合并后 main 的 CI 成功。

`CanvasDocument`、图层、WorkflowDefinition、Run/NodeRun、输出及 AssetVersion 已使用项目作用域。Canvas 固定绑定带 Definition ID 和 Revision，输出读取沿 Run、NodeRun 和 slot 回到正式正文。对象和素材也要求项目一致。项目角色与活动 Session 是现有 API 的鉴权边界。 [初始外键](../../../../server/src/persistence/migrations/001_initial.sql) · [Workflow 运行约束](../../../../server/src/persistence/migrations/019_workflow_node_attempts.sql) · [权限策略](../../../../server/src/modules/authorization/policy.ts)

| 候选 | 改动及风险 |
| --- | --- |
| A · 复用项目技术作用域 | 每份草稿使用自己的私有作用域，内部保持现有 Project、Context、Canvas 和 owner membership 的外键。为项目 payload 增加服务端控制的属主字段。现有 Workflow 和输出接口沿用原有 ID。 |
| B · 独立 Canvas 草稿 | 存储独立 Canvas 后仍需为 Workflow、Execution、素材和资产分配项目。要直接执行则需改项目外键、权限和 Repository。等到执行才换身份会涉及 Canvas、绑定和历史重定位。 |

采用 **A**。工作台只把这类记录显示在「草稿」列表，普通项目列表、邀请及转移入口排除草稿。鉴权同时检查活动 membership 与私有草稿属主。个人草稿 ID 由客户端随机生成，首次有效编辑时由服务端提交；客户端可在当前标签页保存恢复用 ID，服务端按认证用户回读。

- 普通首次编辑把作用域、Canvas、首批对象和收据写在同一事务。Text-first 复用 W01 模板，在同一事务内写 Definition 与两处绑定。上传通过既有对象存储校验后写 Material 与图层，数据库同事务提交。打开、平移、缩放和菜单不触发写入。
- 后续画布编辑保持现有 PATCH 与 Revision CAS。草稿 PATCH 使用原键收据恢复响应丢失，Revision 冲突时保留本页编辑并要求用户明确选择是否读取已保存版本。
- 新字段存在于已有 JSONB。无迁移或回填，原有 Project、Canvas、Workflow 或 AssetVersion 的记录结构无需更改。已有自动创建过的默认项目仍保留，登录入口不再主动创建默认项目。独立草稿和正式项目的归入操作见 [限制](known-limitations.md)。

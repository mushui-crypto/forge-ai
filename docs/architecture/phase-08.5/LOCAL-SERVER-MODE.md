# Local Mode 与 Server Mode 共存规则

## 产品模式

| 模式 | 当前/目标能力 | 数据边界 |
|---|---|---|
| Local Mode | 当前 IndexedDB、现有 Service Graph、本地 Mock Runtime；单机独立使用 | 数据由当前浏览器 Profile 保持；不要求登录，服务端不读取它 |
| Server Mode | 未来登录用户、云端 Project、团队协作；后端 PG/权限服务为权威 | 通过认证 API 访问；服务端按用户与 Project membership 判权 |

两种模式共享 Domain Contract 和可序列化数据语义，不共享存储记录、事务或身份权限事实。

## 模式进入与切换

- 初次使用显示明确 Local / Cloud 入口；产品默认项待确认，建议新建本地项目仍保存在 Local。
- Cloud 入口要求有效登录；服务端无效 Session 时只返回未认证，不在本地读取同 ID 资源来伪装成功。
- 每个打开的 Project Workspace 固定 `storageMode` 和资源作用域。切模式先离开当前工作区，再选择目标模式中的 Project。
- Local 与 Cloud 可恰好存在相同字符串 Project ID；ID 相同不能授权读取另一侧数据。
- API 超时/离线不改变模式，不自动双写或排队写到另一侧。Server 写操作的重试必须携带同一 idempotency key 并由服务端进行幂等判定。

## 归属与数据隔离

- Local Project 无 Server `ownerUserId`，不伪造用户归属。
- Server Project 在创建时绑定创建者为 Owner；成员关系由服务端记录。Owner 转移与退出团队规则待产品确认。
- 服务端所有资源查询与写入都必须同时由经验证 Principal、Project membership、资源 projectId 三者约束；不能只凭资源 ID。
- Local Adapter 只接受当前 Local Project Scope，Server API 只读取认证后 Project Scope。
- Local 的 Task/Agent Mock Runtime 与云端 Agent Runtime 是不同执行环境；Local run 不会在浏览器关闭后由服务器接续。

## 导入与同步

- 不做自动双向同步或静默双写。
- 若未来批准 Local→Cloud：用户明确触发，显示新 Cloud Project 的数据项/数量预览；先 dry-run 校验正式 ID、关联、AssetVersion、Canvas source snapshot 与 Material；写入新的 Server Project 或经显式确认的导入目标。只允许幂等重试，不覆盖既有 Project。
- Cloud→Local 若需支持，使用独立导出/导入包和清楚的来源记录；不能将云端更改反向合并到本地已有数据。
- 导入失败保留源不动；目标写入以 staging/import journal 可恢复，提交前不对用户显示为完整 Project。回滚仅删除本次导入产生且无外部引用的目标记录，不能删源库。
- 以上均是后续建议；本轮未迁移 IndexedDB 数据。

## 异常恢复和用户体验

- Local IndexedDB 不可用时，展示可恢复/重试的本地存储错误；不偷偷创建 Cloud Project。
- Server Session 过期时保留当前未提交编辑的本地内存草稿（若已有），暂停云端写操作；重新认证后由用户决定恢复请求，不将草稿落到另一个模式。
- PG 暂时故障显示可重试和 request id；同一命令使用同一 idempotency key，查询命令状态后再重试，避免重复生成/审核/导出。
- 切模式不删除、重置或改写任一边数据。

## 待产品决策

默认新 Project 模式、导入/导出能力和用户离线编辑是否需本地草稿都待确认。建议首个 Server Mode 只读/新建云端 Project，不支持自动同步及跨模式合并。

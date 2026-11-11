# PostgreSQL 集成报告

## 环境与迁移

- 使用本机 PostgreSQL 17 Docker Compose：开发库 `forge_ai_dev` 与隔离测试库 `forge_ai_test`。C2 的 005/006 都已应用到这两个本地数据库。
- 迁移器按现有 checksum 和 additive 规范运行；005/006 新增表/索引并约束 Project 历史，不重置现有数据。001–004 migration 文件未改。
- 集成用随机邮箱和项目；没有清空测试卷。未连接生产 PostgreSQL。

## 已通过真实 PostgreSQL/API 覆盖

- 创建 Project、初始 Context 和 Owner 同事务；外键真实关联。
- 邀请 Editor/Admin、Token 摘要存储、邮箱匹配接受、拒绝、过期、撤销、重发后旧 Token 失效、重复邀请、已存在成员重邀拒绝。
- 四角色的创建/转移与角色更新；Admin 不能邀请 Admin、修改或移除其他 Admin。
- Editor 改 Viewer、Owner 唯一、Owner 退出/删除保护、跨 Project 隔离。
- 并发邀请只允许一个 pending 记录；并发角色更新保持合法角色；并发 Owner 转让只有一方成功。
- 注入转让历史插入失败，验证原 Owner 和历史事件回滚；删除曾转让的 Project 受 FK 限制。
- 删除未发生转让的 Project 会级联清理其 Membership 与 Invitation；非 Owner 删除拒绝。
- C1 Session 过期后成员 API 拒绝访问；Local 回归在 `npm test` 执行。

当前测试结论以最终执行记录为准；测试脚本为 `scripts/p085-c2-membership.test.mjs`，命令为 `npm run test:postgres`。

最终运行：C2 子测试通过；同一命令的四个 PostgreSQL 子测试 **4/4 通过**。全量 `npm test` **186/186 通过**。测试结束后 test 容器停止、Docker volume 保留。

## 未覆盖

未在真实 PostgreSQL 中注入网络断连/磁盘故障；邀请 accept 与 revoke 同时竞争尚未单独压测；当前项目/成员写入并发量没有性能基准。测试失败时随机构造的记录保留在隔离测试数据库，不会动开发库或生产数据。

# P08.5 后续实施路线

> **2026-11-10 阶段状态：** P08.5-C1 Identity & Session 已在工作区实现并完成目标测试，等待产品验收；未启动 C2/C3/C4、D/E 或 P09。认证的注册开放策略、邮箱验证和邮件服务仍待产品决策。

本路线仅为后续提议。P08.5-B 初次复核发现的问题已在 Final Closure 修复并通过测试，等待产品负责人验收；仍不得在产品验收前开放业务 API 写入。P08.5-C 不在本轮实施。

## 阶段顺序

| 顺序 | 工作包 | 交付物 | 验收条件 | 依赖 |
|---|---|---|---|---|
| 0 | B 验收整改 | Workflow/Review/Export 领域校验、统一错误映射、PG Repository 集成测试 | **已完成，等待产品验收**；P1-A/B/C 负例拒绝，rollback/revision/并发/幂等/历史测试通过；001–003 未修改 | 当前 Final Closure 代码与测试 |
| 1 | C-1 Identity/Session | `identity_users`、`identity_sessions`、注册/登录/登出、cookie/CSRF、审计与失败限速 | 当前工作区实现；真实 PostgreSQL、Chrome Cookie/CSRF、session 生命周期/跨用户隔离通过；等待产品验收 | P08.5-B、架构决策 |
| 2 | C-2 Project Membership | Owner、Project 成员、邀请和 membership Repository | Owner 初始化/成员生命周期及 Project 所有数据关联有确定策略；跨用户 Project 查询拒绝 | C-1、产品决策 |
| 3 | C-3 Permission | `PermissionService`、策略与授权 middleware | 每个路由 role matrix；A/B 跨项目 IDOR 与嵌套资源测试；匿名私有资源拒绝；项目隔离数据库约束测试 | C-2、Project API shape |
| 4 | C-4 Server Project API 与显式模式边界 | `/projects/*` API、前端 API client session mode、明确 Local/Cloud 入口 | Local graph 无回归；Cloud API 无本地 fallback/双写；超时和 session expiry 可恢复；cookie/CSRF e2e | C-1/C-2/C-3；Port ADR 试点 |
| 5 | 之后单领域 Port 试点 | 一个只读或低风险 Project/Context 用例，Local Adapter + Server Adapter contract suite | 同一合法/非法合同；明确事务与错误语义；产品验收后逐个扩大 | C-4、B 整改 |

Identity、Project Membership 与 Permission 按 C1/C2/C3 分阶段交付，保持同一模块化单体；不创建额外微服务、不引入 Redis。

## 需要新增的模块/依赖

- 新模块：Identity、Session、Authorization/Permission、Project Membership、Auth/CSRF middleware、身份审计、auth/project API routes。
- 建议数据库对象（需新 migration 和审查）：`users`、`auth_sessions`、`project_memberships`、邀请与单次重置 token 记录。不能覆盖/重写 001–003。
- 依赖建议：选用维护中的 Argon2id Node binding；Cookie 编解码优先复用现有 HTTP 框架能力或小型受维护库；CSRF 使用可审查的 token 方案。具体 npm 包需实现时检查维护状态、Node 支持和安全公告；不现在升级依赖。
- 邮件发送依赖需产品选服务后才加入。无邮件服务时不可声称邮箱验证、邀请、重置已完整交付。
- 不增加 Redis、Worker、OAuth/第三方登录、对象存储或微服务。

## 预计影响现有模块

- `server/src/api/router.ts`：从只读 health 路由扩展注册路由、请求体解析、cookie/CSRF、状态码和异常边界。
- `server/src/middleware/auth.ts`：从占位类型变成 session resolver，并增加 Permission middleware。
- `server/src/config/env.ts`、启动/关闭：Cookie 安全配置、Session secrets、数据库 pool wiring、密钥配置审查。
- `server/src/persistence/*`：新增 identity/membership repos；现有 Domain PG Repository 需先补 P1 领域校验。
- `src/api/*`：支持明确 credentials/session 行为与类型化 auth errors；禁止自动模式 fallback。
- Local Service Graph/Facade：不迁移现有接口；未来通过兼容 Local Adapter 接入少数 Port。
- `src/infrastructure/repository/*`：先增加 contract tests/适配层，避免改 D1–I1 业务契约。
- Project UI：登录、注册、云端项目列表和模式入口会新增 UI；权限错误和过期态也需呈现。

## 外部产品决策

注册是否开放/邀请制、Email 是否为唯一登录 ID、邮箱验证、邮件服务、用户账号删除/导出、首版角色及权限矩阵、邀请过期、Owner 离开/转移、并发 Session、空 Project 与导入策略、Cloud mode 默认入口、密码重置有效期。默认建议个人 Local 可用无需登录，创建 Cloud Project 必须显式注册/登录。

# API Coverage Matrix

状态值：**Protected** = 实际已认证/授权；**Not exposed** = 当前没有该 Server API，不能视为受保护；**Existing C2** = 由 C2 service 检查；“资源校验”指服务端复合 Project Scope。

| API 路径 / Method | 认证 | 角色 | Project Scope | 子资源校验 | 证据 | 状态 |
|---|---|---|---|---|---|---|
| `/api/v1/projects` GET | Session | 任意活动成员 | Membership join | n/a | C2 PG/browser | Existing C2 |
| `/api/v1/projects` POST | Session + CSRF | 登录用户创建 Owner | 同一事务新建 Project/Owner | Context 同事务 | C2 PG/browser | Existing C2 |
| `/api/v1/projects/:id` DELETE | Session + CSRF | Owner | Owner membership | Project 锁与历史约束 | C2 PG | Existing C2 |
| `/api/v1/projects/:id/members*` GET/POST/PATCH/DELETE | Session；变更 CSRF | C2 冻结矩阵 | membership/service project_id | Member/Invitation 同 Project | C2 PG/browser | Existing C2 |
| `/api/v1/projects/:id/ownership/*` GET/POST | Session；变更 CSRF | Owner transfer；成员 history | membership/project lock | Membership ID 限定 project_id | C2 PG | Existing C2 |
| `/api/v1/invitations/:action` POST | Session + CSRF | 邀请邮箱匹配用户 | token 查找绑定 Project | token hash + email | C2 PG | Existing C2 |
| `/api/v1/projects/:id/canvases*` GET/POST/PATCH/DELETE | — | — | — | — | router 无路由 | Not exposed |
| `/api/v1/projects/:id/assets*` GET/POST/PATCH/DELETE | — | — | — | — | router 无路由 | Not exposed |
| `/api/v1/projects/:id/tasks*`、`/agent/*` 各方法 | — | — | — | — | router 无路由 | Not exposed |
| `/api/v1/projects/:id/workflows*` 各方法 | — | — | — | — | router 无路由 | Not exposed |
| `/api/v1/projects/:id/reviews*` 各方法 | — | — | — | — | router 无路由 | Not exposed |
| `/api/v1/projects/:id/exports*`、下载各方法 | — | — | — | — | router 无路由 | Not exposed |

未暴露接口由 API router 的 deny-by-default fallback 返回 404/405。因为接口不存在，不能把这些响应当作业务授权通过；后续新增路由必须提供逐路由策略和对象级测试。

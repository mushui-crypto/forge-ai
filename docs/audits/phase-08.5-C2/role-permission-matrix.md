# 角色与成员管理权限矩阵

本表只定义 C2 成员管理 API 策略。Agent、Canvas、Workflow、Asset 等业务 API 的完整执行拦截属于 C3。

| 操作 | Owner | Admin | Editor | Viewer |
|---|---:|---:|---:|---:|
| 查看项目成员 | 是 | 是 | 是 | 是 |
| 查看邀请列表 | 是 | 是 | 否 | 否 |
| 邀请 Editor / Viewer | 是 | 是 | 否 | 否 |
| 邀请 Admin | 是 | 否 | 否 | 否 |
| 修改 Editor / Viewer 角色 | 是 | 是 | 否 | 否 |
| 修改或移除 Admin | 是 | 否 | 否 | 否 |
| 修改 Owner 角色、移除 Owner | 否（转让前禁止） | 否 | 否 | 否 |
| 移除 Editor / Viewer | 是 | 是 | 否 | 否 |
| 转让 Owner | 是 | 否 | 否 | 否 |
| 自行退出 | 是（需先转让） | 是 | 是 | 是 |
| 创建 Server Project 并成为首个 Owner | 是（创建者） | 是（创建者） | 是（创建者） | 是（创建者） |

新创建者成为新 Project 唯一 Owner；表中最后一行表达创建身份不预设既有项目角色。

## 角色对内容 API 的定义（C2 合约，不等于现有 API 拦截）

| 角色 | 目标能力 |
|---|---|
| Owner | 全部项目权限，包括设置、成员管理、转让及生命周期管理 |
| Admin | 项目设置、邀请、管理 Editor/Viewer、查看资源；不得改动其他 Admin 或 Owner |
| Editor | 查看、创建和编辑项目内容；可使用创作功能 |
| Viewer | 查看已授权项目内容；不能编辑或发起生成任务 |

当前 C2 只实现 Session 保护的成员 API，并没有切换业务 API 或声称以上内容权限已由业务端点执行。

# Project 数据流与依赖

| 页面/动作 | 原实现 | 当前实现 |
|---|---|---|
| 项目列表、Dashboard 项目卡 | App 静态列表与 `forge-demo-data-v1.projects` | ProjectProvider 查询 ProjectService；正式资产数由 AssetService 查询 |
| 项目详情 / Context | App 的 Project 字段 | ProjectService.get 的 Project 和 ProjectContext ViewModel |
| 创建项目 | `Date.now()` 生成 ID，写 App 数组 | ProjectService.create 分配正式 ID，成功后加入列表并选择 |
| 修改名称/描述/风格/类型/规范 | App 直接改项目数组 | ProjectService.updateDetails；项目 revision 校验 |
| 当前项目 | `forge-current-project` | Provider 以正式 ID 管理；`forge-ui-current-project-v1` 仅保存界面选择 |
| 项目封面/参考图 | 静态旧 ID 映射 | 开发 Seed 的项目上下文显式记录本地静态素材引用；不按项目名称匹配身份 |

```mermaid
flowchart LR
  UI[Projects / Context / 侧栏] --> VM[ProjectProvider / ViewModel]
  VM --> F[Project Facade]
  F --> S[ProjectService]
  S --> J[Journal / Receipt]
  S --> R[ProjectRepository]
  R --> DB[(IndexedDB)]
  VM --> P[UI Preference: 当前 Project ID]
```

启动时先尝试打开已有数据库；不存在或读取失败时显示错误及显式初始化入口，不自动猜测数据库是否被清除。初始化后空列表显示创建项目。切换时只按 ID；同名项目互不合并。Canvas / 其他页面当前收到同一正式 ID，但尚未改接其新 Service。

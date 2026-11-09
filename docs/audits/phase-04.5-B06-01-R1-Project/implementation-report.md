# Project 模块实施报告

日期：2026-11-09。现有 `src/App.tsx` 的 Projects、Project Context、项目创建/编辑对话框和侧栏项目选择已接入 `ProjectProvider → Project Facade → ProjectService`。项目列表、详情、名称、描述、风格、类型及项目规范来自新服务；项目切换传递正式 Project ID。空工作区、初始化错误、保存中、保存错误及 revision 冲突均有可见状态。未启动 Canvas 模块接线。

新 ProjectService `updateDetails` 使用项目锁、revision、Journal、同聚合 CommandReceipt 和恢复分发更新名称与上下文；重复命令返回原结果。Project 列表修复了超过 50 项时只读取第一页的问题。Project 项目卡的正式资产数通过 AssetService 查询。

删除了 App 内的旧项目初始列表、SoulPact 静态项目注入、旧 Project 本地读取/写入、时间戳项目 ID 和项目数组直接修改逻辑。没有删除独立旧 Project 文件：原实现集中在 App 中，并无单独的旧 Project Repository 文件。项目页面冷启动不会读取或写入旧业务 Key；其他模块仍使用旧存储，详见 [旧路径报告](./legacy-project-removal-report.md)。

ProjectContext 的字符串 constraints 保存 UI 所需的项目类型、项目级资产规范及开发 Seed 的本地静态封面/参考图引用；更新时保留其他 constraints。它们没有新增 Project 领域字段。项目选择保存在独立 UI preference `forge-ui-current-project-v1`；存储失败时提示，选择仍保留在当前内存。

本次未迁移、删除或自动清理用户数据。Canvas 仅根据正式项目的封面展示元数据选择原有演示画布外观，存储仍用正式 Project ID；Canvas、Asset、Agent、Workflow 和 Review 尚未接线新业务层。

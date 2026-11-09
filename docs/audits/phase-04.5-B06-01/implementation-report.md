# B06-01 实施报告

日期：2026-11-08。已建立 `src/app/bootstrap/runtime.ts`、ServiceProvider、模块 Facade、展示模型、开发 Seed 和旧 Key Reset。Service Graph 在显式初始化时创建一次，失败可重试；主应用挂载 Provider，但现有页面尚未调用其服务。Graph 动态加载，避免增加主包大小。开发工具以 `?forge-reset=1` 显式打开。

测试项目 SoulPact/Ashfall 使用 Project、Canvas、Asset Service 创建，素材标记 Mock；Seed 使用固定幂等键。新路径不读写旧业务 localStorage，没有双写代码。旧 UI 仍使用旧存储，旧业务写路径目前仍在运行；四个旧模块已标注 deprecated，尚不能称为运行时退役。详细范围见 [旧路径报告](./legacy-mock-retirement-report.md)。

本阶段未执行迁移或清理当前浏览器。没有改动冻结领域契约，没有接入新模型 API。当前交付完成基础准备、隔离测试和开发工具；旧写路径实际退役及页面接线尚未完成，不能将 B06-01 的全部完成标准标为通过。见 [遗留问题](./unresolved-issues.md)。

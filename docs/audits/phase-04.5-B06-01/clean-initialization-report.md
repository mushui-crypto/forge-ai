# 全新初始化

新环境显式调用 `initializeFresh`，以 Web Lock 建立/验证 B03 的统一数据库 schema，再初始化 Service Graph 并检查项目目录。已有环境使用 `connectExisting`；不能在普通打开时自动重建已清除的数据库。并发初始化复用同一 Promise。

仅开发环境可调用 `development.seed('SoulPact'|'Ashfall')`。以固定 actor/幂等键通过 Project Service 创建项目、上下文和 GameSpecification，通过 Canvas Service 创建文档，通过 Asset Service 保存标记 Mock 的文本素材及资产 V1。重复执行返回同一 ID；浏览器刷新后查询同一项目和版本。Chrome 实测两个项目 ID 不同，跨项目访问资产被拒绝。

开发工具页面可显式初始化并执行 Seed；生产构建禁止 Seed。没有把旧 Key 导入新数据库，也没有自动在当前浏览器执行 Seed。

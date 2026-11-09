# H1 契约对齐报告

日期：2026-11-09。本报告保留 H1-01 文档阶段的验证记录；H1 最终状态见 EXECUTION-STATE.md。

## 修改

- 09：增加正式 ExportRequest、Format、Status、SourceSnapshot、FileMetadata、Failure、Record 类型；固定版本、审核只记录、垃圾箱限制和历史保留。
- 10：ExportService / ExportRepository 输入输出、收据、Journal、锁、Guard、恢复和文件规则；增加 export / export_file ID namespace 与 export Journal target。
- 11：六条正式状态转换，ready 不重新生成；下载反馈与生成状态分离。
- 12：关系图、未完成导出素材保护、同库 v3→v4 增量 schema 和历史来源边界。
- 08：H1 Approved addendum，未新建重复 ADR。
- export-contract-report.md：改为 Approved 并统一共享素材路径规则，以 09–12 为正式定义。

## 验证结果

全部 08–12 TypeScript 代码块提取合并后，以本地 tsc --strict --noEmit --skipLibCheck --target ES2022 --moduleResolution bundler --module esnext 编译：PASS。验证临时文件为 /tmp/forge-h1-contract.ts。

额外负向断言：修改快照资产名称、修改版本序号、缺 projectId 的 ExportRequest、download_succeeded 状态均被编译器拒绝：PASS。

发现 10 重复声明 09 已定义的 MaterialMetadata，已移除重复声明并复用领域定义，字段语义未变。

实际状态图提取六条 Export 转换，与批准集精确比较：PASS；ready→generating 不存在。

使用 /tmp/forge-contract-mermaid-check 已有 Mermaid 12.3.0 解析 08–12 全部 5 个图：PASS。没有安装产品运行依赖或调用 Figma。

检查 08–12 的 34 个本地 Markdown 文件链接：PASS，0 缺失。跨文档逐项核对原素材/ZIP、项目归属、垃圾箱、固定版本、审核只记录、幂等、来源保留、同事务文件提交、跨域向前恢复和 schema 边界：一致。

## 实施边界

仅修改冻结文档和本地报告，未修改 UI、业务代码或数据库常量，未执行清理/重置/迁移。当前数据库仍为 v3；v4、ExportService 和 ExportRepository 为已冻结待实施规范，不标记为实现完成。没有将契约校验冒充 Chrome 或 Service 验收。

H1-02 接续已获授权，无需再次确认：先实施增量 schema 与正式 Repository / Service / Recovery / Facade，再接 UI。ZIP 大小、条数与内存上限需作为实现限制测试并记录，超限拒绝而非截断。无需改变已批准产品范围。

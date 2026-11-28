# ADR：共享导出纯工具归属

日期：2026-11-29。基线 `031225c706783a3da751934de4f4d697953b4395`；本批为 P0-4 的单个已授权子项，不代表全仓导入边界治理完成。

## 事实与外部契约

重新检查全部 tracked/untracked 源码、脚本、配置、动态导入、路径字符串与文档：只有一份 ZIP writer。五个 server 模块（character、image-skills、game starter、server-mode ZIP export、Workflow output-card export）、Local ExportService 和 direct-asset-skill 测试共七个直接调用方。其余旧路径命中为架构历史快照、审计上传清单和浏览器网络证据，不是运行时加载器；历史审计文件保持原样。

GitHub 仓库为 private，根 package 为 private 且无 exports/publish 发布合同，没有独立 server package 导出。GitHub 已授权可见代码搜索完整旧路径返回 `total_count=0, incomplete_results=false`；仓库内无外部公开旧路径消费者证据。搜索不能证明不可见私有仓库绝无消费者；本批不据此建立永久兼容层，若后续确认外部消费者，应单独评估兼容需求。

## 方案与 Deletion Test

| 方案 | 删除测试 | 决定 |
| --- | --- | --- |
| 保留 Local 实现，新增 shared 转发 | 删转发即可恢复原结构，五条 server → Local 反向箭头仍存在；增加无独立责任层 | 不采用 |
| 把唯一纯实现原样移动至 `src/shared/export-file-builder.ts`，一次切换七调用方并删除旧文件 | 删除旧文件后运行时仍完整；恢复旧路径会被负向守卫拒绝；实现份数仍为一 | 采用 |

无需 package、barrel、通用 Export Port、框架或依赖。共享模块只负责 Blob 字节、ZIP、名称与摘要；调用方继续负责资源读取、授权、领域错误及持久化。模块无 import，以 Web 标准 Blob/TextEncoder/WebCrypto 运行，不能依赖 Local/Server/Provider/PG、Node 或 UI 全局。server 的精确守卫仅禁止已迁空的 `src/services/export/`，没有凭空禁止既有其他 Local 跨层路径。

## 冻结合同与回滚

实现 26 行逐字保留；不改变条目输入顺序、store 方法、UTF8 flag、DOS 日期、CRC32、local offset、central directory、EOCD、MIME、safeName 或 SHA256。128 MiB 是 payload 总字节，ZIP overhead 不计入；1000 项和 65535 UTF8 名字节均为包含边界；保留两条中文原始错误。各 server 调用方不同授权和错误包装保持独立。

新增 golden 从基线捕获，在基线旧实现与新实现分别运行同一合同；Python 标准库 zipfile 独立解码、CRC 标准 check vector 与 NIST SHA256 向量提供独立依据。实际 Blob 覆盖 128 MiB 成功与超限拒绝、1000/1001 项、65535/65536 名字节、空 ZIP、顺序、offset 与 central directory。AST 守卫检测静态、alias、规范化路径、动态 import、require、URL 引用，单独用负向样本验证；共享模块禁止模块依赖及 Node/UI/网络副作用入口。

Local ExportService、record/file、IndexedDB/localStorage 历史数据、schema 与 OperationRecovery 全部保留。回滚为整体 revert 本批 commit：恢复旧文件及七个 import，不触及用户数据、不重新生成文件、不重放操作。H1 既有历史读取、升级中止、quota rollback 与失联恢复合同继续运行。

## 验证进度

- 基线旧实现合同 5/5，通过、零 skip；新共享模块合同、导入守卫与 H1 合计 18/18，通过、零 skip。
- 真实 PostgreSQL/HTTP/Worker/S3 fixture：direct-asset-skill、workflow-output-cards、canvas-output-cards、p09-e1a-text-export 合计 34/34，通过、零声明 skip；E1-A 包括 ZIP 下载、摘要及权限、损坏、事务回滚与断连恢复。
- Workflow output-cards 在 macOS 上显式只执行 inline text 分支，Linux decoder isolation 图片发布/读取分支未执行；Canvas output-cards 已用真实 RustFS 验证图片和文本保留，不能以此替代 Linux 图片解码验收。没有运行 PP V1.1 Linux 全量门禁或真实模型供应商调用。
- 附加 asset-skills-v03 与 p085-c4-business 真实 PostgreSQL/HTTP 导出回归 12/12，通过、零 skip。typecheck、lint（280 个 MJS 语法检查）、production build 均通过。最终 CI/head 状态在交付报告中记录；本 ADR 不提前宣称最终 CI 绿灯。

未合并、未部署；冻结 head 交由独立复审。

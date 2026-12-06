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

### 独立复审后的守卫合同

`3a1a4ff` 的生产迁移及字节合同通过独立复审，但旧守卫存在两个 P2（括号/常量/file URL 漏检、平台全局漏检）和一个 P3（HTTPS URL/普通属性误报）；原交付不能据此无条件通过。本次增量只改守卫、回归与文档，生产模块字节不动。

守卫使用单文件 TypeScript checker 判断 ESM 词法绑定，不加载领域或平台声明。模块引用支持透明括号/类型断言、字符串 `+`、模板字符串、绑定到 `const` 的字符串以及标准 `new URL`/`import.meta.url`；求值深度最多 20 层且拒绝循环。URL 经标准协议、基址解析和 `fileURLToPath` 解码，只把 `file:` URL 作为仓库文件边界检查，HTTPS URL 保持网络 URL 语义。

无法静态确定的 `import(expr)` 或未被局部绑定遮蔽的 `require(expr)` 给出 `unresolved module reference`，要求改用静态值或另行审查明确例外；当前没有例外表，也没有命中既有实现。以已知 `file:` 基址构造但路径不可确定的 URL 同样拒绝。普通运行时网络 URL 构造不属于模块边界；其后若用于动态 import，仍受前述失败关闭规则约束。规则仅检查 server 模块引用及这一共享文件，不推广到其他目录的既有依赖。

共享工具禁用所有模块依赖，必要自由全局仅为 `Blob`、`BlobPart`、`TextEncoder`、`Uint8Array`、`DataView`、`Error`、`Promise`、`Record`、`Array.from`、`crypto.subtle.digest`；构造器实例上的现有字节/字符串方法由正常局部绑定和生产类型检查约束。`globalThis` 的直接或可静态求值成员也必须落在同一名单，不允许裸 namespace 逃逸；未知计算成员拒绝。局部参数/变量遮蔽与普通属性（包括名为 fetch 的属性）不视为自由平台入口。没有引入通用分析框架；不声明抵抗任意运行时反射、原型篡改或混淆执行的沙箱保证。

独立原始探针全部按预期拒绝或放行；把新回归套在原守卫上为 2 通过 / 4 失败，修复后 6/6 通过，分别覆盖两类漏检与两个独立误报对照。增量共享合同/守卫/H1 合计 22/22 通过、零 skip；typecheck/lint/build 和新 head 的 CI 结果在增量交付报告记录。下方原批服务回归保留为原批证据，本次未冒充重跑。

### URL 对象可变性增量修复

`b9ee98a` 的原 2P2/1P3 已关闭，但独立终审发现新的 P2：`const url = new URL(...)` 绑定保持不变，`url.pathname`/`href` 仍可修改；用 initializer 折叠 `import(url)` 会分析过期目标。真实 Node 探针已证明修改 pathname 后可以加载仍存在的 Local ExportService，本次回归也实际加载该模块但不实例化服务、不读写业务数据。

采用最小窄策略：只有不可变的原始字符串可沿 const 绑定折叠，任何 URL 对象经过变量引用后均不可静态求值，模块加载失败关闭，即使样本没有写属性也不例外。仍支持直接 `import(new URL(静态字符串, 静态基址))`、直接嵌套 URL 表达式、const 字符串参数和 `import.meta.url` 字符串基址。URL 对象变量作为基址、别名或模块参数同样不被假定不可变；需要改成受支持的直接表达式或单独审查明确例外。保留普通字符串与非文件 URL 的既有正向合同，不添加写入/逃逸追踪或通用数据流解释器。

新回归套在 `b9ee98a` 守卫上为 6 通过 / 2 失败，修复后 8/8 通过；共享字节合同/守卫/H1 合计 24/24，通过、零 skip。生产模块及七调用方未修改；typecheck/lint/build 与新 head CI 的真实结果见本次增量交付报告，原批服务 fixture 和 Linux 图片分支限制保持原记录。

Local ExportService、record/file、IndexedDB/localStorage 历史数据、schema 与 OperationRecovery 全部保留。回滚为整体 revert 本批 commit：恢复旧文件及七个 import，不触及用户数据、不重新生成文件、不重放操作。H1 既有历史读取、升级中止、quota rollback 与失联恢复合同继续运行。

## 验证进度

- 基线旧实现合同 5/5，通过、零 skip；新共享模块合同、导入守卫与 H1 合计 18/18，通过、零 skip。
- 真实 PostgreSQL/HTTP/Worker/S3 fixture：direct-asset-skill、workflow-output-cards、canvas-output-cards、p09-e1a-text-export 合计 34/34，通过、零声明 skip；E1-A 包括 ZIP 下载、摘要及权限、损坏、事务回滚与断连恢复。
- Workflow output-cards 在 macOS 上显式只执行 inline text 分支，Linux decoder isolation 图片发布/读取分支未执行；Canvas output-cards 已用真实 RustFS 验证图片和文本保留，不能以此替代 Linux 图片解码验收。没有运行 PP V1.1 Linux 全量门禁或真实模型供应商调用。
- 附加 asset-skills-v03 与 p085-c4-business 真实 PostgreSQL/HTTP 导出回归 12/12，通过、零 skip。typecheck、lint（280 个 MJS 语法检查）、production build 均通过。最终 CI/head 状态在交付报告中记录；本 ADR 不提前宣称最终 CI 绿灯。

未合并、未部署；冻结 head 交由独立复审。

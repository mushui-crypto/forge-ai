# ADR Item56：Workflow 字节身份与 staging 写入依赖分离

基线 main `fc7bc02be9141159220e432dff9d6952d4d8902f`，2026-11-30。接续 PR121 后的剩余范围筛查；本批初始与 PR121 同基线并列；复审后显式合入 PR121 `85e95d0b99c55bdc61ab30c61e25882723e546da` 作为祖先，完整保留 executionFingerprint、两个 resume 入口、冻结 fixture、回归、CI gate 与 ADR20。PR122 依赖该修复，独立于 PR120；未合并 main、未部署。Item43 OPEN/暂停重复浏览器实验、Local 退休否决、Item36 边界保留。

## 问题与真实调用链

`output-card-canvas.captureCanvasOutputs` 为捕获画布文本/图片的固定身份，仅因 `mediaSha` 导入 `output-staging`。后者负责配额、冻结/暂存对象和持久化，并通过 `withTransaction` 带入 PG、领域仓储、媒体解码和 admission 单例。另两个 reader/export 有同一依赖：

| 入口/业务消费者 | 原链 | 完整迁移后 |
| --- | --- | --- |
| OutputCards.create/addCanvas → captureCanvasOutputs | output-card-canvas → staging → PG/配额/解码 | 注入 DB，字节摘要直接依赖纯 owner |
| Card 下载/ZIP/preview → resolveCardExport/buildCardDownload/previewCanvasOutput | output-card-export → staging | 保留原内容/metadata校验，删除 staging runtime 边 |
| Workflow HTTP content → readOutputContent | output-reader → staging | 保留授权/解码/存储合同，删除 staging runtime 边 |
| WorkflowScheduler → stageMedia/verifyStoredOutput | scheduler/staging 自身计算同一种字节身份 | staging 保留全部写职责，使用同一纯 owner |
| promotion → 校验原 bytes / 保存 text Material | mediaSha 和内联原始字节 SHA 两条路径 | 同一纯 owner；semantic command hash 保留 |
| executor → readAssetImage | 原生内联字节 SHA | 同一纯 owner；固定引用与失败分类保留 |

原 `mediaSha` 的所有真实消费模块和三个测试文件已迁移，无旧导出/re-export。加上两个内联重复体，Workflow 的原始字节身份由 `server/src/shared/byte-sha256.ts` 单独负责。Storage 流式 inspect、Provider metadata、Agent 日志与结构化命令摘要不属于本批；不把所有 SHA 语义强行合并。

## 两方案与 Deletion Test

A：各 reader 直接内联 `createHash('sha256')`。可断开 staging，但重复实现扩散到 reader/export/staging/固定来源/文本promotion，缺少单一 byte-view 合同，否决。

B：建立只依赖 `node:crypto` 的 `byteSha256(Uint8Array)`，迁移全部原调用方并删除 staging 旧导出、Asset image/文本promotion 的内联同语义体；保留每个调用方的授权、size、媒体类型、错误和持久化事务。采用 B。没有 JSON/string 通用序列化器、异常包装、状态投影或新依赖。

删除旧函数后生产和测试不再引用 `mediaSha`；三个 reader/export 的 runtime 闭包排除 staging/配额。以同一 Item29 解析器、type 擦除规则统计内部源码模块（含入口；不是包总量或性能数字）：

| 入口 | 原模块数 | 当前模块数 | 差异 |
| --- | --- | --- | --- |
| output-card-canvas | 19 | 6 | 删除14个旧可达模块，增加1个纯 owner |
| output-card-export | 20 | 13 | 删除8个旧可达模块，增加1个纯 owner |
| output-reader | 22 | 21 | 删除 staging/配额，增加1个纯 owner；其他现有链仍保留 |

真实 Node stripped-type loader 对照：旧 capture 单模块导入加载118个内部/外部模块，显式禁止 `pg` 时失败；新 capture 在相同禁用下导入成功，加载57个模块，未评估 staging、PG composition 或 media-admission。数量仅属该本地进程/依赖版本，不承诺启动加速或根服务器总闭包下降。原 staging 顶层没有必须执行的业务写操作；它传递构造的 admission 单例应由真正媒体执行路径加载，不能成为捕获/导出的隐藏前提。真实服务器仍有 scheduler 等 owner，不删除其必需初始化。

反例：`outputDigest('abc')` 的输入是 JSON 编码，包含引号，不能替换 raw bytes SHA；固定版本、size、storage state与canonical payload校验同样不能被摘要函数取代。SHA 相等不是授权、媒体解码或恢复许可。

## 独立行为基线与机器守卫

`workflow-byte-integrity.test.mjs` 的字面标准 SHA256 向量覆盖空内容、abc、UTF-8、非文本字节和有 offset 的 Uint8Array view；不从实现生成期望。Card 下载/内容/base64/header与 Asset reader 覆盖同长度坏字节、截断、取消、未配置 storage 和 JSON摘要区别。原 owner 基线3通过/零skip，迁移后同合同通过。

`workflow-byte-integrity.integration.mjs` 用真实独立 PG/API/actor，创建画布与 Material，捕获/确认 Card，核对落库 hash/size，resolve/下载/ZIP 字节与顺序，并验证篡改 text Material 拒绝422且无新增source、旧revision拒绝409。同一测试针对冻结 main（只改私有 harness 导入路径）及本批均1通过/零skip；原失败不是重新定义合同。导出对象读取为注入内存 fixture，不冒充真实S3或解码。

`workflow-byte-boundary.test.mjs` 使用既有 Item29 图验证传递 runtime closure，而非仅搜索直接 import；三个消费者禁止 staging/配额，Card capture/export 额外禁止 PG composition。还以真实 Node loader 拒绝 writer 加载/不必要 PG，并约束纯 owner 只依赖 node:crypto，禁止旧 mediaSha 导出恢复。CI 接入 byte/边界测试及真实PG集成，无第二执行清单。

变异：把新 owner 摘要改成空字节摘要，新字面行为测试 exit1；给 capture 恢复 staging 侧效应 import，图与真实loader两守卫均 exit1。所有变异还原后再验证。本批没有新增全局零skip政策。

## 验证与限制

相关最终选择集28通过、0失败、0skip：新unit/边界/PG集成、既有 Workflow image executor、read-model、单连接事务与授权；另text Promotion真实PG/HTTP7通过、零skip（含receipt回滚/重放、重启、固定来源/权限）。合计35通过、零skip。`npm run typecheck`、`npm run lint`（319脚本语法+ESLint）、`npm run build`、Item29直接边界check、diff check通过。精确提交CI状态见PR/交付记录，不能用本地结果替代远端checks。

本地 Node24.18.0/PostgreSQL16；未跑需要真实RustFS/cgroup的完整 D1、历史 canvas-output-cards S3 fixture、完整Linux验收、生产S3或付费Provider。三个既有测试文件仅更新已删除owner的导入/调用；workflow-image-executor整文件有本批实跑，其他S3fixture不冒称通过。无schema、数据格式、SQL、可见性、计费或unknown重放变化；回滚为独立提交整体 revert，无数据库/旧数据迁移。

## 任务池校准

P1-2仅本字节身份/依赖切口交付，AssetVersion/Material全血缘和所有跨域写方未全调查。P1-5本轮核对 index→poll-loop：Agent pump立即首轮/固定500ms，四类共享loop延迟首轮/错误退避，直接统一会改语义，暂缓；不是日志关联链全面验收。P0-4最新main692节点4658边、直接门禁0违规，执行字符串/第三方传递边仍是明确限制，不因未知制造新分析器。此前 Conversation/Agent recovery 的 Deletion Test否决、错误文案7项差异与Production admission/display不同合同保留；未调查项不标无价值。

## PR122 复审修复：显式保留 PR121

两个 PR 原为 main fc7bc02 的并列分支，PR121 尚未合并；旧 PR122 相对 main 未删除其文件，但未提供组合版本保证。现将 PR121 原提交作为合并父提交纳入 PR122，避免按错误顺序落地丢失 checkpoint 防护；两个 CI gate、ADR20/21 与任务记录全部保留。checkpoint 实现/测试/冻结 fixture/ADR20 与原提交逐文件一致，全部 mediaSha 调用方迁移与删除仍完整。

组合版本重新验证：checkpoint 黑盒8项与既有 CLI 合同3项、Workflow 相关28项、Promotion真实PG/HTTP7项，共46通过、0失败、0skip。typecheck、lint（320脚本语法及ESLint）、build、Item29 check和diff check通过。执行环境及未覆盖边界沿用上节；远端新head检查另见PR，未用本地结果替代CI。

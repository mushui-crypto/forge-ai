# Item27：测试进程边界候选收敛

2026-11-29；三共享候选已收敛，追加一处保留D1工具的退出谓词修复；下文初筛和续审保留为分阶段证据，最新结果见末节，不代表服务器领域边界全面审计。

## 基线

已读 AGENTS、architecture README、inventory 任务池和 Item19/26 记录。首次 fetch 因本机 127.0.0.1:7890 代理不可用失败；命令级禁用 HTTP proxy 后 fetch origin main 成功，HEAD 与 origin/main 均为 6b067941b6905bc3c9928b74bb8d731b7bb4db8b，无需 merge/rebase。既有 package-lock.json 修改未触碰（SHA256 c3633f57624fab3c9f845915f1748ec5fe7589f1a02631160ae103426aba3b2f）。

## 候选一：阶段 regression runner

消费者是 scripts/p09-c02-02-regression.mjs、p09-c02-03-regression.mjs 等历史 CLI。实际两入口已只 import scripts/lib/phase09-regression.mjs 并调用 runPhase09Regression；共享模块已拥有 spawn 循环。Item19 ADR 记录三个原执行体已删除，且保留 checkpoint、计数和最终汇总差异。故本轮不重复实施，也不为不同 argv 再引入 manifest。无剩余可删重复执行体的证据；本候选关闭。

## 候选二：D1 crash-test 子进程合同

真实消费者 scripts/p09-d1-fixes.test.mjs:264 fork scripts/lib/p09-d1-cleanup-process.mjs；另有 scripts/lib/p09-d1-media-process.mjs 负责 Scheduler 媒体 checkpoint。两子入口确实重复 NODE_ENV/IPC gate、本机 hostname/54330/forge_r1_UUID 数据库所有权校验、pool/provider 创建和 checkpoint 通知。

不同合同不可抹平：cleanup 在 delete 前/后永久等待父进程 SIGKILL，unexpected-completion/failure 无消息正文；media 在 execute/put/get/commit 多处等待，正常完成需 provider.close、pool.end、disconnect，failure 带 message。R2 multi-worker runner 另有 release barrier、诊断和有界强杀，不能视为同一个执行合同。Linux resource runner 则拥有隔离清理职责，不能合并进一般 child helper。

初筛结论（后续已收敛）：不选共享实施。当前可安全共享的只是测试安全校验与几行通知；把 pool/provider 生命周期统一会改变故意被杀进程的退出语义，尚无足够删除收益抵消风险。父消费者及退出合同的后续结论见第三候选。

续审范围限定为追踪 media 的实际 fork 消费者、提前退出/超时/强杀的 listener 安装顺序并量化重复正文；只有发现可删除的完整父进程生命周期重复后再立项。最小后续验证需包含 checkpoint 前退出、checkpoint 后 SIGKILL、stderr、超时清理，随后在独占 PG/S3 fixture 跑原 D1 用例。禁止改生产 Worker、数据库规则、checkpoint 顺序或引入 context bag；不以 fake IPC 测试替代真实 crash 验收。

## 第三候选有界续审：media 父消费者与退出竞态

全仓 `rg p09-d1-media-process` 仅命中本记录及 phase-09/d1-nonmedia-convergence.md 的历史夹具表；`rg 'media-process|d1-media|d1_media_evidence' scripts .github package.json` 未找到实际父 fork、表建表或执行入口。故更正此前暗示：media 是现存 IPC 夹具，但没有可证明的当前真实消费者，不能凭它和 cleanup 的文本相似立共享生命周期 owner。

当前真实父入口仍为 p09-d1-fixes.test.mjs 的 killAt。fork 后同步安装 message 与 stderr data listener，然后 send；until 等 checkpoint，failure/unexpected-completion 或非空 exitCode 立即报错；成功后发送 SIGKILL，再安装 once(exit)，finally 在 exitCode/signalCode 均为空时重复强杀并等待 exit。kill 与 once 之间无 await，未发现可证明的事件丢失窗口；整个子测试没有 AbortSignal，只有外层 node:test timeout 和 until 的轮询截止。stderr 被消费但不等待 close；没有进程组/后代清理合同，也没有证据表明 cleanup 自身启动后代（它只做 PG 与 S3 delete）。不能将此推论扩展到孤立 media Scheduler 可能调用的媒体解码后代。

存在一个具体诊断缺口：checkpoint 前信号退出时 exitCode 仍为 null，父轮询不会立即识别 signalCode，而会等 until 超时；finally 会因 signalCode 非空跳过强杀。最小 Node probe 启动自发 SIGKILL 子进程并等待真实 exit，输出 `{exitCode:null,signalCode:"SIGKILL"}`，证实此谓词缺口；并非证明测试永远挂起，也未复现真实 PG/S3 失败。未发现需要以通用 runner 合并才能修复的问题。

结论：第三候选不实施共享。无当前 media 父消费者，无法删除第二份活跃父执行体；两夹具 gate 仅数行，统一它不能改善用户路径，却扩大测试安全合同改动面。本方向本轮收敛，不再延伸全仓/server 模块审计。若另立具体修复，只需在 killAt 的提前退出谓词检查 signalCode，并用 checkpoint 前正常退出/信号退出的无 DB probe 验证立即失败；退出等待可预先注册以明确合同，但不声称当前顺序已复现丢事件。不要删除孤立 media 文件，历史回归保留意图尚未确认。

本次只运行上述无数据库进程 probe、调用方搜索与 diff-check；未跑 D1 PG/S3、媒体 Linux cgroup、超时/abort/后代管道集成测试，也未改变任何产品代码。三个候选均未形成有足够删除收益的共享实施批次；此前的“media 父消费者待追踪”现收敛为“仓库未发现当前消费者”，不代表仓库外调用不存在。

## 最新：活跃保留工具的信号退出诊断修复

精确位置 scripts/p09-d1-fixes.test.mjs 的 killAt / until 回调：原先只检测 child.exitCode !== null，现加 child.signalCode !== null。真实调用是该文件的 PG/S3 cleanup before-delete/after-delete 用例；npm test 的 scripts/*.test.mjs glob 包含此文件，scripts/p09-d1-fix-verification.mjs 和 p09-d1-a-gate-verification.mjs 也显式调用它。未发现 media-process 当前父调用，本改动与它无关；不是生产 Worker 修复，也未证明当前CI具备PG/S3前提并实跑此分支。

checkpoint 前信号退出会令 exitCode 保持 null，旧回调持续返回 false，直到 until 固定15秒抛 Timed out，丢失已有 stderr 诊断；finally 已同时检查两个字段，不会再强杀已退出子进程。本次只让已有失败路径立即报告，不改变 killAt 的 SIGKILL、退出监听、清理、超时值、abort或后代管道合同；没有新增进程树清理能力。

新增 scripts/d1-cleanup-exit.test.mjs 从真实文件提取并执行实际轮询回调，以真实Node子进程验证 SIGKILL、exit(0)、exit(7)，另对照活跃checkpoint成功；不复制谓词另造一份实现。临时旧谓词副本跑同套测试为3通过/1失败，唯一失败为signal退出未抛错；新版本4通过/0跳过。测试在exit后直接调用轮询验证立即失败，无需等满15秒；不是完整PG/S3 crash验收，也未测试孙进程管道或abort。

本批仅三文件，无共享框架或产品变更；lockfile SHA256仍为基线值。PR与精确head CI由交付报告附上，未合并或部署；PG/S3集成未运行，生产代码无变更。

## 最终可审验证范围

新增回归执行从真实 killAt 文件提取的原始回调字节，且执行从真实 p09-c02-03-fixture.mjs 提取的 until 函数字节；没有复制退出谓词。源码接缝若变化会显式失败，不静默退回镜像实现。真实子进程覆盖 SIGKILL、自然0退出、非零7退出，验证exit字段及实际until立即失败；活跃checkpoint保持成功。第五项让真实存活子进程等待until原默认15秒超时，最后SIGKILL并等待exit，验证未缩短timeout掩盖问题。实跑旧谓词临时副本4通过/1失败，唯一失败为信号退出；新版本5通过/0跳过，默认超时用例15031.94ms。lint（296脚本语法及ESLint）、typecheck与diff-check通过；原始日志为/tmp/item27-new-tests.log和/tmp/item27-old-tests.log，输出摘要附PR正文。

该回归默认由npm test glob发现；当前CI为显式测试列表，未包含新文件或完整D1 cleanup分支，本批只允许三文件故不扩大CI配置。CI绿灯只证明现有门禁通过，精准回归另附本地证据；没有PG/S3、abort、孙进程继承管道或完整cleanup进程故障集成证据。真实cleanup没有AbortSignal，本次不新增它；信号退出后已有finally不会重复杀进程，15秒误等仅影响保留测试工具的失败速度与诊断，不影响生产领域数据。

三共享候选最终均不实施：阶段runner已完成收敛；cleanup/media子入口仅重复少量安全gate且生命周期不同；media父生命周期无当前第二消费执行体可删。本方向关闭，不继续扩展全仓审计；本次只修复有真实调用方的退出识别缺口。

## 独立复审后的持续门禁补充

395be35 的独立审查通过，后续补充覆盖缺口：CI 的现有 Script syntax and phase-09 regression contracts 命令追加 d1-cleanup-exit.test.mjs，避免仅由本地或 npm test glob 执行。此前“CI未包含新测试”的说明只适用于395be35；本补充提交起持续运行该回归，但仍不运行完整D1 PG/S3场景。

用完整真实 killAt 源码替换 callback-only 接缝，与真实 until 一起执行其原 try/finally。唯一源码替换是 import.meta.url 的等值源文件URL绑定；fork注入真实Node spawn，保留实际IPC通道，原 child.send 请求到达子进程后才触发响应。fixture数据库/桶变量仅占位，不调用PG/S3。信号退出、自然0、非零7均约78–82ms按原stderr拒绝；checkpoint分支真实发送IPC消息，原killAt执行SIGKILL、等待exit并写diagnostic。存活子进程等默认15秒后由原finally强杀回收，断言在测试兜底清理前检查exitCode/signalCode；兜底finally再等exit及close，防止断言失败泄漏子进程。

五项完整生命周期回归通过，超时15036.73ms；用它替换旧的超时用例，常规门禁仍只付一次15秒等待。完整源码若无法提取则明确失败，无复制谓词或通用进程框架。原始日志：/tmp/item27-complete-killat.log；旧谓词对照与组合CI命令结果另随本批交付。该测试仍不覆盖生产Worker、后代进程树、AbortSignal或真实对象删除，不扩展全仓治理完成度。

最终本地验证：同套完整生命周期测试对临时旧谓词副本为4通过/1失败，仅signal退出等待15023.58ms后抛Timed out而非原stderr；新增CI组合命令实跑22通过、0失败、0跳过（81.90秒），见 /tmp/item27-complete-killat-old.log 与 /tmp/item27-ci-command.log。lint（296脚本及ESLint）和diff-check通过。本补充只改CI、此记录和回归文件；一行退出修复未再改，lockfile哈希保持原值。

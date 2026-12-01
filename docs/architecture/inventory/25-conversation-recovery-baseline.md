# 会话恢复与历史关联 PG 基线

2026-12-01；重新 `git fetch origin main` 成功，`origin/main` 为 `13d1d2bdaa0ee32c9dacf27a57217866aa9e8354`。本批继承筛查文档 a66f7d6，运行期代码与该 main 一致。没有迁移数据库结构或删除历史读取能力。

## 调用方与历史数据

`runner.ts` 的流式回调写 `saveReplyPreview`，Director checkpoint 也写该入口；回复提交调用 `appendReply`，后者写 marker、消息和 message_id 后删除 preview。失败 checkpoint 和继续执行分别需要保留完整 partial 与有界展示 preview。API conversation detail 一次 SQL snapshot 组合消息、进度与运行，UI/后续模型上下文依赖这些不同投影。

022 建立 conversation/run/message 关系，039 引入可空 message_id 和 preview，041 允许同一 prompt 的重跑，042/044 调整 preview/checkpoint 长度。旧 worker 只在同事务写 marker 和回复消息，留下 preview，不能假设每条历史 marker 有 message_id。当前读取仅对有 preview 且事务身份唯一、双向计数唯一的候选推断 runId；无 preview 的旧消息维持 null，歧义不能猜测。

方案 A 删除 preview 或 legacy_candidates：前者把失败内容、单调更新和最终可见性责任转给消息表/UI，后者丢失仍由旧 worker 写出的历史归属，均非安全删除。方案 B 保留两个事实及明确兼容读取，在真实 PG 中强化边界回归；本批采用 B。不存在已证明能完整删除的独立重复层，不以搬 SQL 或新增 repository wrapper 冒充治理收益。

## 复用与新增断言

- `director-mixed-version.test.mjs`：原有同事务唯一关联、没有 preview 的历史 null、并发刷新原子 snapshot、完成隐藏但旧行保留、outcome_unknown 的恢复内容；新增短片段和等长不同内容不能覆盖前缀、失败 partial 内容、同事务两条回复保持 runId=null、后续歧义不能破坏已有唯一历史关联。
- `director-live-stream.test.mjs`：复用真实 API/Worker/PG 与受控 transport，覆盖流式边界、失败 prefix、完成隐藏、两次继续执行的 continueFrom 和原 run partial 保留；没有付费模型请求。
- `director-crash-recovery.test.mjs`：复用八个 kill/fault 阶段的真实子进程和持久恢复，检查未知结果不重派、回复数量、preview 与恢复动作。

新增断言没有新增 Node test 数量。一次性副本变异：去掉长度条件，新断言以 `XXXXX !== ## 正式` 失败；移除 candidate_messages 唯一约束，新断言以错误非空 runId 失败；均 exit1，随后恢复运行期原字节。

## 环境、迁移与真实结果

先尝试自有 Docker PG16.16（无宿主端口映射）和 Node22.23.5 共享网络 namespace；PG 可用，但 macOS node_modules 中 sharp 不支持 linux-arm64，三文件加载失败，0 pass/3 fail/0 skip，不是业务失败或通过。

依协调者授权改用一次性副本 `/tmp/forge-post130-native`，自有 Homebrew PG16.14、Node24.18.0/npm11.16.0；数据目录 `/tmp/forge-post130-native-pg`、监听 localhost:54347，SQL 确认 version/data_directory/inet_server_port 后才执行。仅副本 `scripts/lib/p09-c02-03-fixture.mjs` 的固定端口 54330 改为 54347，其余 localhost、数据库名及随机建库/删除规则不变；仓库共享 fixture 未改。迁移查询实际得到46条，最小001_initial.sql、最大051_resume_partial_image_invocation.sql（编号有历史缺口，不称51条）。fixture 每次完整应用校验迁移，测试后删除其随机库。

原 main mixed-version 测试单独基线1 pass/0 fail/0 skip。补断言后三文件命令为 `DATABASE_URL_TEST=<自有隔离连接> node --experimental-strip-types --test --test-concurrency=1 scripts/director-mixed-version.test.mjs scripts/director-live-stream.test.mjs scripts/director-crash-recovery.test.mjs`，首次24 pass/0 fail/0 skip；恢复变异后最终复跑24 pass/0 fail/0 skip（16.6秒）。证据日志 `/tmp/forge-post130-{original-mixed,director,final,mutation-monotonic,mutation-ambiguity}.tap`、迁移查询 `/tmp/forge-post130-migrations.log`，仓库不依赖临时文件。

上一批8个 Worker 日志测试只证明固定 stderr 字节/隐私/唯一 serializer 和六条装配错误输出，不证明本页会话恢复、PG 历史数据或全库日志。这里的24个测试也不代表生产 Provider、PG17、全套 Linux 或浏览器验收。仅修改 MJS 回归与文档，执行 node --check、git diff --check；未跑 typecheck/build，未触发 Actions 或打开 PR。

## 剩余范围与停止依据

本切口基线与缺口断言完成，删除候选已由实际需求否决，停止运行期重构。补查知识 adapter：host/provider 在构造时冻结，SSH 与 local 的启动 argv 不同，不能因均为 spawn 合并成统一动态配置；逐任务 actor gate 与此配置仍是不同职责，root 传递全链未调查。全 API 字段映射、跨 tab 缓存、storage/migration 日志关联、UI 一致性等继续沿24号任务池开放；本批时间预算结束，不宣称全库候选收敛。下一批优先知识桥 root/host 安全边界调用矩阵，其次 API 字段重复映射，实施前仍须独立行为基线和两方案删除检验。

清理：仅停止本批自有 PG 数据目录对应进程、删除自有容器 forge-post130-pg16；临时日志与停止的数据目录保留供复审。运行期仓库文件与副本恢复后的 SHA1 均为 2f18cd32c4b03b56601e171e2345694212d29de0。

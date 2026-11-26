# AG-REC-02 · Agent 长文本恢复生产发布

2026-11-26，**合并 Go，生产发布 No-Go。** 三次门禁均已自动回滚，生产继续使用 Production Plan V1 的镜像。历史会话已校验，R1 真实续写待恢复功能正式上线后由用户主动触发。

## 集成与 CI

| 项目 | 结果 |
| --- | --- |
| 开发分支 | `codex/ag-rec-01`，验收基线 `252779086007aab5bbad1d3c576811065ec70eb8` |
| 集成 | [PR #71](https://github.com/mushui-crypto/forge-ai/pull/71)，从 Production Plan V1 的 `1076ee6487d6` 合并，main 合并提交 `1aced0117b7edc7067538bc46cf970c1cc1f04d4` 与验收基线的 Git 文件树完全一致 |
| 代码审查 | 发布方审查了流式计时、续写锁与幂等、历史正文和费用投影、制作画布入口。未发现新增 P0/P1。PR 留有审查评论 |
| 自动检查 | [开发分支 CI](https://github.com/mushui-crypto/forge-ai/actions/runs/45776250462)、[集成 PR CI](https://github.com/mushui-crypto/forge-ai/actions/runs/45776294552)、[合并后 main CI](https://github.com/mushui-crypto/forge-ai/actions/runs/45776621758) 均通过类型检查、Lint 和生产构建 |
| 本地全仓 | 801 项中 783 通过、12 跳过、6 失败。失败名称与基线逐项相同，涉及 D03-A/B/C/D 历史迁移夹具、P08.5-D 知识上下文断言、D4-R2 交付措辞断言 |

## 生产镜像及调用链

三次切换使用的候选镜像为 `forge-ai:1aced0117b7e-media`，镜像 ID 为 `sha256:274cbaa394a38ee0b45f3e43891a88ae7ef8a03f23ee7ee7da1554127e6ba1cc`。运行容器的 OCI revision、API、Runner、TokenBox Adapter 文件摘要已核对。公网 JS、CSS 与容器内构建产物逐文件匹配。

- 候选运行容器使用 `FORGE_DIRECTOR_SEPARATE_CONTENT=false`。结构化正文沿用默认等待上限，应用连接 30 秒、响应头 120 秒、首个有效增量 120 秒、流式空闲 60 秒。有效正文和推理增量可续期，累计执行时间没有上限。
- Node 22.23.5 / Undici 6.29.1 直接请求 Provider，底层连接可能先于应用上限超时。发布镜像在禁网容器内通过模拟时钟测试，正文持续进展 650 秒后正常结束，仅收到保活及空数据时按 60 秒空闲期限中止。连接、响应头、首段和 Markdown 长流也在同版本镜像内复测，两组共 5 项通过。
- 生产 Caddy 活动配置的 FORGE 路由未设置上游 transport 或 stream_timeout。浏览器提交后轮询持久化状态，模型 SSE 由后台 Worker 消费。Worker 每秒续租 30 秒租约，取消与异常恢复按原路径处理。第三方 Provider 内部时限未做付费实测。[分阶段策略及配置名](../ag-rec-01/timeout-policy.md)
- 图片、Workflow 和 Skill 沿用各自的执行策略。发布时确认队列排空、Asset Worker 健康、3 个 Skill 已配置，媒体和 Workflow 隔离服务运行正常。

## 数据库与《魂契》历史兼容性

本次无数据库迁移。切换前用生产备份在隔离库还原 79 张表，39 条迁移的版本与校验和逐条一致。暂停写入并排空任务后另做最终备份，检验归档目录和 SHA-256。候选运行时迁移账本最新条目仍为 `044_director_content_checkpoint.sql`。

用候选镜像的会话、上下文和 Trace 读取代码，在生产数据库只读事务中核对原始请求、完整 8,057 字部分正文及原 Invocation。旧调用仍为 `outcome_unknown`，usage 仍为 NULL。原消息符合继续生成条件，后续会话上下文包含原需求及带中断状态的正文末段。上下文遵循预算，完整正文保存在原检查点。

切换前、候选运行期间和最终回滚后，对原会话、消息、Run、运行详情、检查点、Invocation、任务、事件、恢复记录及关联逐组比对行数与摘要，结果一致。验收未在该会话执行写操作，独立 QA 项目的 Invocation 计数也为 0。

## 浏览器验收

真实 QA 项目在前两次候选窗口中通过 Production Plan V1、规划全文、画布、资产版本及 Workflow 验收。恢复、转换及补充请求截图使用公网候选前端和合成会话。Artifact 的截图来自同一构建的本地浏览器，已读到全文末段。真实《魂契》正文仅作生产只读验证。

| 截图 | 取证环境 |
| --- | --- |
| [中断恢复](01-恢复操作.png) · [完整策划转换](04-转换入口.png) · [补充请求](05-补充请求.png) | 公网候选前端，合成会话 |
| [Artifact 全文](06-Artifact全文.png) | 本地构建，合成会话 |
| [Workflow](09-Workflow.png) | 公网候选前端，生产 QA 项目 |
| [制作画布](02-制作画布.png) · [规划全文](03-规划全文.png) · [资产](08-资产.png) | 回滚后对照，生产 QA 项目 |
| [候选窗口 API 超时](diagnostic-gate.png) | 第三次门禁，生产 QA 项目 |

## 未通过的门禁

前两次门禁均在 Chrome 跨页面访问的调试调用中超时，第三次在候选前端读取 QA 制作画布时出现 API 超时。回滚后从公网连续读取同一 QA 制作规划三次均成功（2.109、0.731、0.723 秒），Chrome 也完成了画布及资产读取，但使用服务器侧代理复核 Workflow 时控件加载超时。上述结果无法定位为单一前端、API 或网络问题。

重新开放发布窗口前，应在稳定版本先复现并记录卡住的具体 HTTP 请求及服务端耗时，再让同一套生产浏览器检查在候选镜像上完整通过。当前生产健康端点返回 200，回滚后原会话摘要与发布前一致。

## 回滚

生产发布备份位于 `/opt/forge-ai/deployment-backups/agrec02.1aced0117b7e.cZc4wO`，包含切换前 Compose override、Caddy 配置、镜像版本记录、数据库归档和校验和。前一镜像为 `forge-ai:1076ee6487d6-media`，ID 为 `sha256:a59d1aa7d003d79e215850b107afe99326efc2e4abf6a652205f3efd12e5ff0b`。

三次切换的失败退出均触发旧镜像恢复。最终只读核验确认生产实例运行上述旧镜像，公网健康检查正常。

按现有发布流程取得发布锁，启用写入维护窗口，排空 Agent、Workflow、媒体任务后停止 app。恢复备份的 `compose.override.before.yaml`，以 `docker compose up -d --no-deps --no-build app` 启动前一镜像。核对镜像 ID、公网健康检查、迁移账本及原会话摘要，通过后恢复 `forge.caddy.before` 并重载 Caddy，重新开放写入。应用回滚沿用现有数据库。备份用于独立的数据恢复决策，以保留发布后的用户写入。

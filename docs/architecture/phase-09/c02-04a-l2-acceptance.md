# P09-C02-04A L2 最终补证


> 产品确认更新（2026-11-13）：C02-04A **Accepted / Closed**，依据本轮用户明确确认及 Notion 路线图已同步状态。以下 Ready for Acceptance 是技术补证完成时的历史结论，测试证据不改写、不重跑。B 仍 Blocked，D1 整包未关闭，G03 Planned。

日期：2026-11-13（Asia/Shanghai）

结论：**Ready for Acceptance**。四项补证全部通过，未发现本范围 P0/P1。满足本次 C02-04A L2 技术退出条件；正式 Closed 等待产品负责人确认。C02-04B 保持 **Blocked**，D1 整包不关闭，G03 保持 **Planned**。

## 四项补证

| 补证 | 结果 | 直接证据 |
|---|---|---|
| A Promotion 专属 Chrome E2E | **Pass** | 真实 Chrome 157.0.8103.52、Server Mode、HTTP API、独立 PG 测试库；打开已提交 Text Run → 选定 Text → 输入名称 → 鼠标点击“另存为资产” → HTTP 201 → 资产模块打开真实 AssetVersion 和 Text Material association → 整页重载后读取同版本 → 浏览器携原始 body/Idempotency-Key 重放，资产/版本/Receipt 均保持一份。Workflow 行显示 Simulation，返回值及持久化 Version.material.mock/sourceOutput.simulation 均为 true。既有 Canvas PATCH 写入固定 assetId/versionId 后 GET 可读；未扩展交互。7/7 检查通过，未捕获异常 0。 |
| B COMMIT 前连接中断 | **Pass** | 仅在自建 `forge_r1_<uuid>` 库安装 Receipt AFTER INSERT 测试 trigger，通过 `pg_sleep` 停在 Receipt 已插入但 COMMIT 尚未发出的位置；观察本库 `pg_stat_activity` 的 PgSleep 后用独立连接 `pg_terminate_backend(pid)`。HTTP 返回失败，Material/Asset/Specification/Version/association/reference/Promotion Receipt 均为 0。移除 trigger 后原键重试及再次重放成功，各表仅一份。 |
| C COMMIT 成功但响应丢失 | **Pass** | 测试 HTTP 代理转发真实请求，读完真实上游 HTTP 201 后销毁客户端 socket，不转发响应；客户端 fetch 失败，数据库七类记录已持久化。直接查 Receipt 中的原始 Version；用相同 key 重试，返回完全相同结果。重试期间为六类领域表加 BEFORE INSERT 拒绝 trigger，重放仍成功且行数不变，证明不再执行 Promotion 资产写入。 |
| D 服务重启后重试 | **Pass** | Promotion HTTP 201 后保存原 key 和结果，停止原 API OS 进程，启动不同 PID 的新 API 进程连接同一测试库；以原 key 重试，返回同一完整结果与 AssetVersion，七类行数不变。Receipt 持久化幂等不依赖进程内缓存。 |

机器结果、代码指纹和环境见 [results.json](c02-04a-evidence/results.json)，Chrome 明细见 [browser-results.json](c02-04a-evidence/browser-results.json)，[资产截图](c02-04a-evidence/promotion-asset.png) 与 [窄屏观察截图](c02-04a-evidence/promotion-narrow.png)。截图为合成测试用户和资产；未复制带 Session/CSRF 的原始网络日志到仓库。

## 事务与幂等核对

核对调用链：`business-router.write` → `withTransaction` → `createPostgresRepositories(pool,{client})` / tx-bound `ServerModeService` → `promoteTextOutput`。Material、Asset、Specification、不可变 AssetVersion、association、来源引用、Receipt 和成功审计共享同一 PoolClient/BEGIN/COMMIT。Repository 的 executor 绑定该 client，atomic 在已有事务时直接执行，不创建独立事务。Promotion 不调用 Storage 对象写入、模型、外部 Provider 或异步副作用；未发现事务外不可回滚写入。

事务内先取得按 project/key 的 advisory lock，再查询 `C02-04A-Promotion/text-output` Receipt；相同语义返回原 result_snapshot，不同 payload hash 返回 409。项目授权和有效 Session 在返回 Receipt 前检查。四并发同键只新增一份记录；Admin/Viewer 重放 404、未登录 401、跨项目/伪造 Output 404、路径/body 不一致 422。原 Workflow Run payload 不变。AssetVersion AFTER INSERT 注入异常仍整体回滚，已有资产不受影响，移除故障后原键安全重试。

上述提交边界补证与现有 AssetVersion 回滚证据足够覆盖本轮原子性风险；Material/Asset/来源引用等逐步骤窗口未穷举，未将未执行窗口冒称实测。冻结契约、SQL019、Graph Contract、Canvas v2 均未修改。

## 实际执行与计数

| 命令 / 范围 | 最终通过 | 失败 / 跳过 |
|---|---:|---:|
| `node --experimental-strip-types --test scripts/p09-c02-04a-promotion.test.mjs` | 7/7 | 0 / 0 |
| `node --experimental-strip-types --test scripts/p09-d1-nonmedia.test.mjs` | 43/43 | 0 / 0 |
| `node --experimental-strip-types --test scripts/p09-d1-a-gate.test.mjs` | 22/22 | 0 / 0 |
| `node --experimental-strip-types scripts/p09-c02-04a-browser.mjs` | 7/7 | 0 / 0 |
| 合计（唯一测试/检查项） | **79/79** | **0 / 0** |

Node 统计为 72，其中包含 3 个父测试（实际子场景 69）；Chrome 为 7 个检查，不将四项补证再次相加。三个 Node 文件先以同一 `--test` 命令合并执行，见 [targeted.log](c02-04a-evidence/targeted.log)。测试装配完善后仅重跑受影响的 Promotion 7 项及 Chrome 7 项，见 [promotion.log](c02-04a-evidence/promotion.log)、[chrome.log](c02-04a-evidence/chrome.log)；重复执行不累加为覆盖数量。

测试编写调试期间，首次 Chrome 在可选 Canvas 引用检查使用了错误的测试请求字段，返回 422；修正脚本为既有 `upsert/deleteIds` 与 `assetId/versionId` contract 后通过，未修改生产契约。截图检查还发现原测试 launcher 没有存储环境，资产页显示未配置提示；测试 fixture 新增默认关闭的 `localStorage` 选项，仅 Promotion fixture 显式启用本机测试适配器，重跑后素材列表/版本关联正常且无 alert。这些是测试装配修正，未发现或修复业务缺陷，不把调试轮当最终失败或额外验收轮。

## 测试环境与版本

- HEAD：`f58e61f71244885f058eb54b9604daa7e6c2eac4`，使用原有 dirty 工作区；原未提交修改全部保留，未提交/推送/合并。
- 本轮相关源码/脚本 SHA-256 聚合：`46dd3c6850a806a7ec38f1870165dd85340f3ed65e29e8217a697650f0fc81bd`；逐文件哈希见 results.json。非全仓库指纹。
- Node v24.18.0、macOS arm64；PostgreSQL 17.11（本机 54330 测试集群），每个 suite 创建并删除独立 `forge_r1_<uuid>` 库，迁移使用既有文件。
- Chrome 157.0.8103.52，独立临时 profile；真实 Vite proxy/API 进程与独立 Simulation Worker；1440×1080 主流程，390×844 观察截图。
- 测试存储适配器仅指向既有本机 9000 端点；Promotion 的 UTF-8 content 在 PG Material payload 持久化，不声称本轮验证了 S3 下载/媒体预览。来源/引用专项沿用真实私有 TXT 对象验证并清理其自有对象。

## 变更与未执行范围

仅增加 Promotion 测试 fixture、PG/HTTP 恢复专项、Chrome 专属脚本、证据文件；既有 fixture 只增加默认关闭的本地存储测试装配选项；更新本记录和非冻结验收矩阵。无业务代码或类型契约变更，故未重复 Typecheck/Lint/Build；本轮 `git diff --check` 通过。

未执行 `npm test` 全量、PostgreSQL 278 完整矩阵、C02-03 全部 28 项、Chrome C02-03 全部 23 项、两轮全量浏览器回归、媒体资格测试及 D1 fixes 整套。原因：未改变共享事务、Repository、权限、Runtime 或 UI 业务实现；已按 Promotion 调用链覆盖非媒体、来源/引用/权限/幂等专项。未运行 Material/Asset/来源引用各 INSERT 后穷举故障。没有媒体处理、真实 Provider、付费模型、生产部署、E1/C03/D2/G03 或基础设施研究。

## 最终验收边界

C02-04A 标记 **Ready for Acceptance**，等待产品负责人正式确认；不自行标 Closed。C02-04B 仍被媒体安全/硬隔离等资格证据及独立进入授权阻断，D1 整包保持 Acceptance Blocked。G03 保持 Planned，不启动全局架构审查。下一阶段不自动启动。

---

## 历史记录：最终补证前

以下原始记录保留其当时的 Not Run 与结论，由上方最新证据更新当前状态，不回写历史：

# P09-C02-04A L2 阶段验收记录

日期：2026-11-13（Asia/Shanghai）

结论：**非媒体核心路径通过；L2 整包暂不关闭**。已用真实 PostgreSQL 受控数据库验证正常资产化、回执重放、并发单赢家、权限隔离和事务回滚。Promotion 专属 Chrome 端到端脚本、COMMIT 响应丢失注入、服务重启后的 Promotion 重试尚无现成测试入口，因此不冒称完成。

## 核对结果

已阅读实施记录、开发门禁最终报告、Promotion/API/UI 实现、GD-02、Graph Contract 与 Approved ADR。开发门禁最终报告中的 Blocked 结论属于 Promotion 实施前历史快照，未被改写。

当前真实链路存在：

- `POST /api/v1/projects/:projectId/workflows/executions/:executionId/outputs/:outputId/promote`
- `withTransaction` + tx-bound `ServerModeService` + 同一 `PoolClient`
- Material、Asset、Specification、AssetVersion、Material association、来源引用和 Promotion receipt
- Server Mode Workflow Output 列表与显式“另存为资产”调用链
- 来源回执包含 Workflow Run、TaskRun、NodeRun、Attempt、Output Batch、Output ID、port/item 与 Simulation 标记

## Promotion 验收

| 场景 | 结果 | 证据 |
|---|---|---|
| 正常 Text 资产化 | 通过 | 真实 PG fixture：Output → UTF-8 Material → Asset → AssetVersion；返回并持久化同一 asset/version/sourceOutput。 |
| 重新读取 | 通过 | 同一 fixture 查询 Asset/Version/Material association，数据保留。 |
| 同键重放 | 通过 | 第二次请求返回相同 AssetVersion，receipt 数量保持 1。 |
| 并发重复请求 | 通过 | 4 个并发请求返回同一 Version ID；advisory lock + receipt 生效。 |
| AssetVersion 写入失败 | 通过 | PG trigger 在 `asset_versions` INSERT 后注入失败；assets、versions、materials、promotion receipts 均为 0。 |
| 权限隔离 | 通过 | Admin/Viewer 返回 404；未登录返回 401；跨项目 fixture 沿用 404。 |
| 伪造 Output ID | 通过 | API 返回拒绝；路径 ID 与 body ID 不一致返回 422。 |
| 不支持类型 | 代码核对通过，专项未独立落库执行 | `promotion.ts` 只接受 `text@1`，JSON/Boolean/PNG/JPEG 会拒绝。 |
| 未提交 Output | 代码核对通过，专项未独立落库执行 | 查询只连接 succeeded Attempt 的 committed slot；不存在返回 404。 |
| Simulation 继承 | 通过 | 真实 fixture 返回 `simulation:true`，Material mock 与 sourceOutput 保持该标记。 |
| 原 Run 不变 | 通过 | Promotion 只写资产/Material/receipt，不更新 Workflow Execution、NodeRun 或 TaskRun。 |

## 事务与恢复边界

已验证一个提交前故障窗口的整体回滚。以下窗口本轮没有受控注入入口，标记为 **Not Run**：Material INSERT 后故障、Asset INSERT 后故障、来源引用 INSERT 后故障、Receipt INSERT 后故障、COMMIT 前连接中断、COMMIT 成功后的响应丢失、服务重启后重试。现有 `withTransaction` 和 command receipt 结构支持这些路径，但结构性判断不替代故障注入证据。

## Chrome

既有 `node scripts/p09-c02-03-browser.mjs`：23/23 通过、无未捕获异常，覆盖 Server Mode、Run 历史、权限、窄屏和刷新恢复。Promotion 专属“打开 Run → 选择 Text → 另存为资产 → 刷新查看资产”本轮没有独立 Chrome 脚本，标记 **Not Run**。

## 回归验证

- `npm run typecheck`：通过
- `npm run lint`：通过
- `npm run build`：通过
- `npm run test:p09-c02-03`：28/28 通过
- D1 输出/非媒体专项：45 通过、0 失败、2 Media Skipped
- `npm test`：576 Passed、0 Failed、2 Media Skipped；本轮未改变媒体跳过策略
- Chrome C02-03：23/23 通过

## 结论与剩余阻断

C02-04A 的真实非媒体核心写入、来源继承、幂等、并发和权限路径可以进入下一步专项加固。L2 阶段验收不能标记为“全部关闭”，因为 Promotion 专属 Chrome、COMMIT 响应丢失、重启恢复及剩余故障窗口尚无直接证据。

C02-04B、媒体处理、真实 Provider、付费模型和生产发布继续阻断；本轮未启动这些范围，也未修改冻结契约或提交/推送代码。

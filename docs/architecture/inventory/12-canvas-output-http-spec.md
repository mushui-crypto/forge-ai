# Item26 ADR：Canvas Output HTTP 职责收敛

状态：本地实施与定向验证完成，待 PR checks 与独立复审；未合并或部署。
基线：main ff171aff899226267be52a9febd9c607070ac7e3（PR101）。

## 决定与实际变更

将 workflow-outputs 完整 HTTP 分派与五个专属校验函数从 business-router.ts 收敛至 canvas-output-handler.ts。router 删除原执行体与专属 imports，以显式请求参数及 read/write/authorizeWrite/capability 窄函数调用 handler；没有新 context bag、registry 或领域服务。收益是通用 router 不再拥有 Output 协议编排，非重复解析器合并，也非纯函数搬目录。

真实消费者为 src/services/workflow/canvas-output.ts 的 HTTP clients、src/server-mode/useProjectWorkflowNodes.ts 的 list/create 与 src/components/canvas/CanvasManagedOutput.tsx 的配置、选择、重生成和执行/历史读取。消费者 HTTP 路径、请求与结果保持原样。WorkflowExecutionApi 与 repository 仍拥有领域和版本状态；无前端或 Local 兼容改动。

## 冻结合同

认证、CSRF、body/key 提取、read transaction 创建/完成、write 事务提交/回滚、拒绝审计及全局错误映射仍由 router 原包装拥有。handler 不 begin/commit/release、不创建第二连接、不吞授权异常。GET 保持 canvas.read 后 workflow.read、owner/editor 隐藏及 requireProjectCanvasOutput 顺序；未配置 runtime 的 503 和非法 route 的 404 不变。

四类 mutation 保持 canvas.write 包装内 workflow.write 授权及项目归属检查；能力 gate、operation 名、digest 字段/排序、advisory lock、receipt 查找/冲突/返回及 recordReceipt 顺序原样。所有写依赖同一 PoolClient；POST 的 201、execution runtime 自定 status/data、重放 payload、revision CAS、未知 outcome 不重放不变。字段白名单、version、byte limit、图片比例/尺寸、错误 status/code/message 不变。Local 兼容、Server 入口、schema/迁移、版本存储和 UX 不改。


## 可审文件

server/src/api/business-router.ts；server/src/api/canvas-output-handler.ts；scripts/canvas-output-handler.test.mjs；scripts/fixtures/canvas-output-router-ff171af.ts.txt；scripts/lib/frozen-canvas-output-router.mjs；.github/workflows/ci.yml；本 ADR 与 inventory/README.md。既有 package-lock.json 修改排除，私有配置与临时 runner 不入库。

## 冻结基线与历史限制

冻结 fixture 与 git show ff171af:server/src/api/business-router.ts SHA256 相同：
52904cbc45f66e5daed7a67c11ec32cb10d8dfe5133885e43627e8ca1400b77b。
loader 校验 hash 后从原依赖位置加载原字节，浅克隆 CI 不依赖历史提交。
首轮仅占位 ID 的1080组合未到达业务分支，不作为充分验收；首轮 PG 因未配环境skip，后续已补独占DB实跑。以下为最新证据，并不声称媒体全量验收。

## 本轮验收补充：有效身份与独占 PostgreSQL

新增有效 UUID factory 差分：8 个真实 route 分支（list/detail/history/create/type/selection/regeneration-draft/executions）× 5 种场景，共 40 组旧新响应和完整有序轨迹比较。旧 expected 来自冻结原 router factory，未由新 handler 生成。runtime 领域方法用窄 fake，授权/SQL/事务/receipt/audit 继续经过两个真实 router；所有事务 db 参数断言同一连接，所有调用结束断言连接释放。比较 receipt INSERT 的随机 UUID/时间时只归一化这些非确定值。

补充断言：正常请求确实到达 runtime 且状态码正确；receipt replay 不再执行 mutation；workflow.write 拒绝返回404且不访问 runtime；revision 冲突为409并ROLLBACK；receipt 写入失败ROLLBACK。直接 runtime 缺失顺序断言保留。差分测试3项全部通过（原1080占位请求仍仅辅助中央失败回归，不再作为成功证据）。限制：execution 领域执行在差分中 fake，未在这里断言完整领域状态机；真实路径由现有 PG 套件覆盖。

私密读取已有测试配置，创建 forge_output_b_fixture_ 随机独占DB，经现有迁移与正常 API/Scheduler 运行 workflow-canvas-output-b.test.mjs；finally DROP DATABASE WITH FORCE，runner 退出0。首次命名不符合套件安全前缀被拒，清理后以规定命名重跑。最终16项：13 pass、0 fail、3 skip。真实覆盖包括 outsider 404、跨项目 selection 404、expected revision/continuation 409、execution idempotency replay、失败初始化事务回滚；使用 fixture provider，没有付费模型。3项因本机无 delegated Linux cgroup v2 decoder 跳过：image AssetVersion冻结、image Slot branch、legacy output.canvas 投影。媒体分支未验收，不把skip视为通过。

测试命令及结果：node --experimental-strip-types --test scripts/canvas-output-handler.test.mjs（3 pass）；独占DB runner /tmp/item26-real-pg.mjs（上述PG结果）；npm run typecheck 通过；Lint（295脚本语法及ESLint）与Build均通过。git diff --check通过，原lockfile SHA256未变。未改前端、未提交或开PR；本记录与工作区交独立复审。

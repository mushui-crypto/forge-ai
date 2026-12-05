# Production Plan V1.1 本地集成验收

本地功能验收基于 `codex/pp-04`，集成分支为 `codex/pp-v11-integration`，提交 `86b0c49`。基线 main 为 `1aced0117b7edc7067538bc46cf970c1cc1f04d4`。验收使用隔离 PostgreSQL、本地 RustFS、真实 Worker 与 Chrome；模型结果来自夹具。PP-04 三个提交和原验收截图保留在分支历史中。

## 能力与证据

| 能力 | 实现和验收范围 |
| --- | --- |
| 任务与版本 | 045 扩展现有 `production_task_executions`，Agent 与 Workflow 共用 Attempt 查询，用项目及 Task Run 标识一次执行。保留原 Workflow 外键。见 [PP-05 ADR](../pp-04/ADR-PP-05-task-attempt.md)。 |
| 文本 | Director 生成可阅读的 Artifact 或调用画布文本工具。Canvas Text 的固定正文来自成功工具 Invocation。画布中仍可定位节点。 |
| 图片与 Skill | 生成画布图片、写入本地对象存储、提升为 AssetVersion、固定版本、调用已注册的角色分层 Skill。独立素材 Worker 的两次视觉调用各自取得授权并回写 Invocation 和用量。 |
| Workflow | 已绑定任务执行指定 Definition Revision。上游生成的真实文本由下游 Agent 按确认的输出 ID 读取，并写入派发快照。 |
| 人工确认 | 046 保存来源引用，047 追加审查记录。拒绝候选和零预算失败都保留此前确认的主成果。确认采用新版后，已派发任务仍有原快照；画布投影对已确认下游核对依赖版本。 |
| 执行范围与调度 | 单任务、选择集、阶段复用同一 Coordinator。阶段传入该阶段任务 ID。缺少前置时允许显式补选；授权限于确认范围。默认并发 1，上限 2，生产与 Fixture 分开配置。 |
| 暂停、取消、恢复 | 批次授权与 Run 检查点控制新派发。失败可重新预检；结果未知进入人工核对。D03-C 独立验证 Worker SIGKILL 与相同执行身份恢复。 |
| 预算、费用、Trace | 每个实际调用检查剩余调用数、图片数和输出 Token 上限。授权额度按最大输出预留。费用未知在界面显示未知。通过任务执行记录进入原 Trace Viewer。 |
| 界面 | 沿用 PP-04 画布、项目 Button、Select、Input、DangerConfirmation 与弹层视觉。浮动操作栏进入预检，收起生产控制后可查看轻量进度。 |

## 本地复现

先启动项目现有的隔离 PostgreSQL 和 RustFS，准备项目测试环境和 Chrome。浏览器读取本地构建产物。执行以下命令。

```sh
npm run build
npm run lint
FORGE_AI_ENABLED=false npm test
FORGE_AI_ENABLED=false FORGE_V11_BROWSER=true FORGE_V11_EVIDENCE_DIR=docs/architecture/pp-v11/evidence node --test scripts/pp-v11-batch.test.mjs
```

运行生产协议的模拟 Worker 仅访问本机 API，凭据与响应由测试生成。[桌面截图](evidence/batch-desktop.png) · [390px 截图](evidence/batch-390.png)

### Linux 媒体隔离复现

复用 P0-02/PR #33 的一次性 Docker LinuxKit 隔离布局、Workflow Output Phase B 的 cgroup v2 用例，以及 PR #44 / E01 已验证的私有 cgroup 子树修复。无需改变媒体隔离模块或放宽测试断言：

```sh
scripts/pp-v11-linux-acceptance.sh
```

脚本优先使用已有 `forge-local-workflow-chromium:media` LinuxKit 镜像；没有时可通过 `FORGE_V11_LINUX_BASE_IMAGE` 指定 Linux Node 镜像。它按当前 lockfile 重装依赖，启动隔离 PostgreSQL 17 与 RustFS，使用内部 Docker 网络、私有 cgroup namespace 和一次性特权测试容器。测试容器将自身移入 `supervisor` 后委派 `memory`/`pids` 控制器；解码器子树设为 512 MiB、零 swap、96 PIDs，媒体解码器自身仍受 256 MiB、零 swap、32 PIDs 的产品限制。数据库、对象存储和 API 端口均不发布到宿主机。

脚本固定执行 P09-D、P0-03A、Workflow Output Phase B（`FORGE_OUTPUT_PHASE_B_REQUIRE_MEDIA=true`）及 V1.1 单任务/素材 Worker 模拟验收。环境、内网、cgroup 配置、各套件完整 TAP、容器日志、数据库连接数和结束时资源快照保存在每次运行新建的证据目录。D03 历史 checkout 继续复用 QA-BASELINE-01 的 Git 固定 SHA 夹具；在宿主机设置现有隔离测试数据库后单独运行 D03 测试，因为 LinuxKit 媒体容器不另装第二份 Git 实现。

2026-11-26 验收使用 Docker Desktop LinuxKit arm64、Linux 6.12.76、cgroup v2。P09-D 13/13、P0-03A 2/2、Phase B 16/16（先前 3 个 cgroup 子场景不再跳过）、V1.1 批次与 Asset Worker 2/2 全部通过。D03-A/B/C/D 历史迁移 4/4 通过。Docker 结束时测试容器 16.59 MiB、PostgreSQL 46.45 MiB、RustFS 26.27 MiB；这些是结束瞬时用量，不代表峰值。完整证据见 [LinuxKit 验收](evidence/linux-20261126194425-53035/)。

Linux 专项发现 PP-08 追加式审查迁移后，确认图片成果没有写入素材历史引用，且审查时图片对象缺失会泄漏底层 409。修复后，无法读取的候选按 `422 INVALID_PRODUCTION_OUTPUT` 拒绝；确认的每个图片成果以 `production_task_result_selection` 追加素材引用。新增 048 对旧审查历史幂等回填，保持 045–047 原迁移不变。P09-D 进一步删除并重放该引用迁移两次，确认历史引用恰好恢复一条且素材继续受保护。D03-A/C/D 预期列表已纳入 048。

## 迁移、发布与回滚

1. 核对生产数据库备份及恢复点，记录已应用迁移和历史 Workflow、计划、成果计数。在副本上依次应用 045–048，校验项目外键、旧 Workflow 关联、Agent Attempt 回填、成果来源、审查历史和已确认媒体引用。
2. 先发布支持逐次授权协议的素材 Worker，再发布兼容 API 和前端。保持正式批次开关关闭，先做业务读取门禁。单任务、阶段和多选控制、冻结输入与进度实现见提交 `7c26560`。Worker 关闭等待、上传后的项目资源刷新和编辑器重开修复见 `e83994f`。保留原 Director 正文协议配置。
3. 在隔离环境配置 `FORGE_PRODUCTION_BATCH_ENABLED=true`，关闭 Fixture，验证单 Item、并发 2、逐次派发限额、跨阶段人工确认及结果未知路径。真实模型容量与实际价格需另行授权核实。
4. 发布前核对在途 PR。#72 在核查基线上可干净集成；#73 与本分支的三个 D03 期望迁移列表及固定历史 checkout 重叠，集成时须保留 045–048；#74 与浏览器验收脚本重叠，须协调变更并复跑。核查时三项 PR 都尚未合并。
5. 回滚时先暂停现存批次、核对并保存已派发调用与未知结果，然后关闭正式批次开关、停止新派发。保留已应用数据库迁移和新执行证据。切回旧 API 前在副本验证其能读取现有 Agent 行；需要数据库时间点恢复时单独核对和保全备份后的所有业务写入。

## 验收边界

预算参数为模型调用数、图片数和输出 Token 数。输入 Token、货币定价及供应商账户额度没有可验证的统一预授权合同。并发门禁用于正式批次；真实供应商与多实例吞吐尚未做生产容量验证。素材 Worker 的端到端批次用例覆盖角色分层，其余 Skill 的算法回归与批次端到端证据分别计数。历史数据库验收使用 Git 固定版本生成的测试数据。生产快照、真实付费模型和生产部署均未操作。

## PP-11C 上线前的实测结果与发布判定

| 检查 | 结果 |
| --- | --- |
| 构建和静态检查 | TypeScript 项目构建、Vite 生产构建、ESLint 均通过。 |
| 默认全仓回归 | 805 项，793 通过，12 条件性跳过，0 失败。六项旧失败均已执行通过，包括 D03-A 至 D 的真实历史迁移、P08.5-D 和 D4-R2。 |
| V1.1 专项 | 两项通过。覆盖重复预检同一 ID、零预算拒绝新调用、保留已确认成果、跨进程逐次授权、未选前置保持等待、跨阶段恢复后消费固定正文、采用新版后将已完成下游标为待复核及取消未派发任务。 |
| UI 与 impeccable 检查 | 1440×960 桌面及 390×844 窄屏，真实 Chrome。空格切换任务，Enter 打开项目 Select，End 选择并发 2 并提交选择。检查横向溢出、控制台错误，逐张检查截图，将窄屏并发标签改为单行并对齐预算字段。 |
| 专用数据库补测 | G01-B2、G01-B3、G02-B 共 3 项通过。W01 为 4 通过；W02 为 2 通过、1 项上传子场景因该套件未配置 S3 跳过；W03 为 2 通过。Workflow Output Phase B 为 13 通过，3 项 Linux 媒体隔离子场景跳过。 |
| 独立 Phase C 浏览器门禁 | 独立空数据库和真实 Chrome 复测 6 项通过。原测试假定刷新总会回到项目列表，且在旧预览面板中查找正文。现等待新文档就绪，在实际 Artifact 阅读器验证同一份已提交正文，并按主线提交 d7848007 的图标按钮设计检查 24×24 尺寸。维持固定 Workflow Revision、图片设置、依赖变更、迭代失败和未知结果的断言。 |
| 当前环境条件 | 默认全仓仍有 12 项条件性跳过：3 项显式测试库、5 项专用数据库、2 项 Workflow Output 专用数据库、2 项需要 Linux 解码隔离。它们没有被记作通过；P0-03A、P09-D 和 Phase B 媒体场景另在 Linux 隔离环境执行并单列证据。 |

**本地及 Linux 媒体集成 Go，生产发布 No-Go。** 除已有的 805 项回归、正式批次和 Workflow 浏览器验收外，LinuxKit 媒体隔离、Asset Worker、私有存储和图片成果链路已完成，无条件跳过的媒体子场景现已执行。D03-A/B/C/D 针对 048 的历史升级验证全部通过。

远端 main 仍为 `1aced0117b7edc7067538bc46cf970c1cc1f04d4`。PR #72、#73、#74 已在本地集成分支合并；集成 PR [#75](https://github.com/mushui-crypto/forge-ai/pull/75) 指向 main，提交 `86b0c49`，两项 GitHub Actions 检查均成功，PR 可干净合并。尚未在部署副本执行 Worker 协议/容量、数据库恢复和生产浏览器门禁。生产 QA 凭据和只读服务/数据核验程序不在本工作区，当前不能形成候选镜像的生产证据，因此不合并、不部署、不开放 Production Batch，也不标记 Production Verified。原生产配置与《魂契》数据未读取或修改；没有使用付费模型。

## PP-11C 最终发布判定

**Production Plan V1.1 · Production Verified**。生产副本、两阶段发布及独立项目浏览器验收已通过。正式 Batch 仅在受控项目开放。镜像、迁移、回滚和 CI 记录见 [PP-11C 生产发布记录](pp-11c-release.md)。

## 研发收尾

**Production Verified / Feature Frozen**。研发主线转入《魂契》R1 实际游戏制作。后续通用生产管理需求以实际制作中记录的问题和能力缺口为依据。

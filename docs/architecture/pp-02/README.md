# Production Plan V1 集成验收

2026-11-26，在分支 `codex/pp-02-production-plan` 完成。开发基线为远端 main 的 `0cf1dfc`。

## 从需求到画布

| 用户操作 | 可观察结果 |
| --- | --- |
| 在 Director 中讨论玩法 | 回复留在聊天中。 |
| 要求完整策划，再点击「转换为制作画布」 | 先得到全文 Artifact。转换时服务端按当前项目、会话和消息 ID 取原文，同一来源的重复转换可识别。 |
| 上传 TXT／Markdown 简案，明确要求拆到画布 | Director 读取导入文本，生成阶段、可验收任务和依赖，保存为可编辑草稿。 |
| 修改任务要求、移动任务、调整依赖或重命名阶段 | 使用已有 ID 提交增量命令。写入时校验草稿版本、最终依赖图和引用，非法变更整批回滚。 |
| 发布并开始制作 | 用户显式发布不可变修订。人工任务可固定项目资产版本，工作流任务可绑定已有 Workflow 修订，随后通过原有入口执行。 |

**数据与职责。** 复用项目级 Production Plan 的草稿、不可变快照、幂等回执、权限和执行关联。画布按计划、阶段、任务 ID 渲染同一份数据。首次创建时计算可用位置，移动与折叠存入服务端草稿。新增阶段分配新位置。任务编辑不触发全图布局。

**成果追溯。** 任务详情可读取固定资产版本或 Workflow 成果及其来源修订。来源修订和选择版本随历史保留。修改任务需求后可查看旧成果及「待复核」状态。已有成果的任务通过 Director 删除时需要明确确认。新建或转换制作规划只调用文本规划能力。

**界面。** 沿用 Industrial Creative。按 impeccable 检查交互层级、键盘操作和窄屏阅读。制作画布使用项目 Button、SearchField、Radix Select、Dialog、Collapsible 和统一样式的文本输入。任务卡可直接打开，阶段移动手柄支持方向键，版本菜单通过 portal 渲染。

## 三类真实 Director 输入

使用隔离 PostgreSQL、真实 Director 提交接口和 Runner，以及 gpt-6.1-sol 文本适配器。以下任务数来自服务端重新读取的规划。

| 案例 | 输入方式 | 阶段 / 任务 | 拆解示例 |
| --- | --- | ---: | --- |
| 《魂契》 | 明确建立画布 | 5 / 9 | 战士操控与武器动作、场景探索与魂契战斗、遭遇编排及运行测试 |
| Roguelike 卡牌《余烬契约》 | 聊天生成完整策划，引用原回复转换 | 9 / 31 | 核心战斗、卡池与遭遇、单局流程、数值平衡；覆盖一幕验证到三幕首发 |
| 模拟经营《海湾工坊》 | 将已有简案拆到画布 | 7 / 19 | 建筑与仓储、生产配方、经济循环、停产及亏损诊断 |

卡牌案例在转换前检查规划数未变。三个案例的任务均为制作目标，尚待实际生产。测试适配器禁用图像和生产工具，最终核对 Workflow 执行记录为零。[完整分组、任务要求及完成条件](./live-results.json)

另用真实 Director 修改《魂契》夹具中的「战士规格」。模型仅更新指定任务的完成条件，其他五项任务、所有阶段和布局逐字段一致。[增量修改记录](./live-edit.json)

三类样本和增量修改的成功验收共 9 次文本调用。计入排错共 13 次请求，其中 11 次返回成功用量，合计 68,366 tokens；一次被供应商拒绝，一次流式超时，两次均无用量回执。已修正创建 Schema 的供应商兼容问题，并简化增量操作的结构化输出合同，成功复测。实际账单以供应商记录为准。

## 工程与交互验证

- `typecheck`、`lint`、生产构建通过。定向回归两批分别通过 67 和 8 项，覆盖任务执行、批次、提案应用及修订沿袭。

- 本机开发库先通过 pg_dump 备份并核对归档目录，再运行仓库原迁移补齐 038–044。重复执行报告 migrations are current。备份留在本机，SHA-256 为 `97e4721b0df56af96e1086d3b58abbceb37630095ceb4c8339c06ad94ce835f8`。PP-02 本身复用 JSONB 草稿和修订字段。
- D03-A 的项目删除已采用异步协议。测试现在检查 202、pending、随后读取为 409；隔离夹具未启动删除 worker。业务删除实现沿用原行为。
- W02 在独立的临时 PostgreSQL 库和本地 S3 测试桶验证私有画布，3 项通过、0 项跳过。运行后清理测试资源。
- 定向测试覆盖 Director 意图、文本／Artifact 流式回复、画布连接、Workflow 交互、资产固定版本、D03 版本与成果选择，以及 PP-02 规划 CRUD、并发、回执、角色和依赖回滚。
- 浏览器从正常项目画布入口打开，检查折叠、刷新恢复、详情、窄屏编辑和保存。保存后再次提交 Director 读取，校验其获得最新任务要求。浏览器使用可重放夹具，真实模型验证走相同服务端入口。 [桌面画布](./canvas.png) · [390 px 任务详情](./task-390.png)

### 复现

按仓库开发基线启动本地测试 PostgreSQL 后，可执行以下命令。付费文本验证需单独提供凭据并显式启用。

```sh
npm run typecheck
npm run lint
npm run build
node --experimental-strip-types --test scripts/pp02-production-board.test.mjs
FORGE_PP02_BROWSER=true FORGE_PP02_EVIDENCE_DIR=docs/architecture/pp-02 node --experimental-strip-types --test scripts/pp02-production-board.test.mjs
FORGE_PP02_LIVE=true node --env-file=.env --experimental-strip-types scripts/pp02-live-acceptance.mjs
FORGE_PP02_LIVE=true FORGE_PP02_EDIT_ONLY=true node --env-file=.env --experimental-strip-types scripts/pp02-live-acceptance.mjs
```

## 已知限制

- V1 展示单层阶段，草稿保留父阶段字段。每份规划绑定一个可编辑画布，单份最多 30 个阶段、80 个任务。
- 长文本导入支持 TXT／Markdown，单份上限 48,000 字符。首次生成的阶段横向排列，较大规划可使用图层导航定位。
- 草稿画布沿用项目 owner／editor 权限。当前窗口在 Director 提交完成后刷新，其他会话的视图按约 20 秒间隔读取，冲突时需重新读取后保存。
- 真实案例评估规划内容与落库行为；运行测试、游戏程序和美术任务均保留为待生产目标。未验证全仓所有历史测试脚本。

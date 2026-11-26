# PP-01 项目制作规划 · 架构审查与 V1 提案

2026-11-26，评审基线 `0cf1dfc`。建议沿用现有 D03 Production Plan，在同一份项目规划上增加动态阶段、可校验的增量命令和 Canvas 视图。用户可以先得到一份可读的策划案，也可以明确要求直接生成制作画布。创建画布只产生规划草稿与视图。启动某项生产仍由已有执行入口单独授权。以下 B 节为现状，C 节及验收表为待批准设计。

## A · 本机基线

| 检查 | 本次实测 |
| --- | --- |
| Git | 初始工作区干净。HEAD、本地 origin/main 与远端 refs/heads/main 同为 `0cf1dfc21cc2f5bc45294a2fdc2644cf065ce9d4`。默认代理 127.0.0.1:7890 拒绝连接，单次直连 git ls-remote 成功。 |
| 锁文件 | Node v24.18.0、npm 11.16.0。DirectorReply 动态导入 remark-gfm，清单及锁文件均有记录，原安装树的 npm ls 为空。npm ci --prefer-offline --no-audit --no-fund 恢复 403 个包，remark-gfm@4.0.1 的 ESM 默认导出实测为函数。清单和锁文件零差异。npm 对 argon2、esbuild、fsevents 给出安装脚本审批提示。 |
| 编译 | npm run typecheck、npm run lint、npm run build 均通过。Vite 6.4.5 转换 2,083 个模块。 |
| Server Mode | 独立本机 API 进程关闭 Agent runtime、禁用 DB 连接，health 和 system/info 返回 200、ok 和 v1，随后关闭。单独只读连接开发库、测试库，均可读取计划、选择、消息表的元数据。开发及测试 PG 容器健康，测试 RustFS 在运行。通过下述 D03 隔离用例实际走过有身份、PG 与本地对象存储的 API 路径。 |
| 迁移水平 | 对照仓库 39 个 SQL 文件，本地测试库 39/39 且校验和一致。开发库 32/39，已应用项全部匹配，缺 038–044，包含删除流程和长回复 Artifact。当前开发库不能作为完整 Director 联调基线。本次仅核查，保留开发库现状。正式联调可使用按锁文件和全部既有迁移初始化的独立库。 |
| 定向回归 | 5 个测试文件共 37 项，35 通过、1 失败、1 跳过。Director 固定意图回放、Canvas 连接与 Workflow 交互回归通过。D03-A 的计划、权限、固定修订与重启读取断言执行至删除步骤，脚本第 162 行仍期待同步 200，当前删除协议返回 202 pending，后续断言未执行。W02 缺专用 fixture DB 参数跳过。未运行全仓测试或浏览器端到端验收。 |

复核命令（仓库根目录，测试使用仓库约定的隔离 PG、RustFS）：

```sh
node --experimental-strip-types --test scripts/d03-a-production-plans.test.mjs scripts/director-intent-fixtures.test.mjs scripts/w02-direct-canvas.test.mjs scripts/workflow-interaction-regressions.test.mjs scripts/p09-c02-02-connections.test.mjs
node --experimental-strip-types docs/architecture/pp-01/check-cases.mjs
```

## B · 已有实现与缺口

| 领域 | 可直接复用 | 需要扩展或新增 |
| --- | --- | --- |
| 项目计划 | 项目内多个 Plan、Brief、草稿版本、固定发布修订、稳定 task.id、manual/workflow、固定 workflowRef、按 ID 的依赖 DAG、草稿 CAS 和命令收据。[领域类型](../../../src/production/domain.ts) · [服务](../../../server/src/modules/production-plans/service.ts) | 当前 phase 只有 planning/production/delivery。解析器重组字段，现有编辑器按枚举分段并回写完整任务。动态 Group、任务预期产物与完成条件需贯穿解析、保存、发布及旧编辑入口。[编辑器](../../../src/server-mode/ProductionPlansWorkspace.tsx) |
| Agent 执行计划 | ReviewStep 有工具、输入、预期产物、完成条件与依赖；执行侧有授权和修订。复用字段含义与已开放的执行入口。[合同](../../../src/agent/plan-review-contract.ts) · [审阅校验](../../../server/src/modules/agent-runtime/plan-review.ts) | 执行计划有 2–6 步和按步骤序号的前向依赖，当前审阅工具限固定生产上下文读取。项目任务可达 80 项且按稳定 ID 关联。进入单个任务执行时传 projectId、planId、已发布 revision、taskId 和要求，再由现有执行合同拆步。规划编辑不产生 taskRun。 |
| Director 与 Artifact | Director 已区分 discussion/design/planning/canvas_text 等，回复正文最高 48,000 字符；已有卡片、引用、全文阅读器。[意图与工具白名单](../../../server/src/modules/agent-runtime/director-plan.ts) · [阅读器](../../../src/components/artifact/ArtifactReader.tsx) | “添加到画布”已有文本语义。新增“转换为制作画布”和专门意图，读取完整消息正文或选中文本，独立于通用文本卡。 |
| 计划建议与版本 | production_plan.get 等为只读工具。现有 proposal 支持 task add/update/remove、校验 diff、审核应用到草稿，发布时冻结 lineage。[工具合同](../../../server/src/modules/agent-runtime/server-tool-contract.ts) · [提案校验](../../../server/src/modules/agent-runtime/proposal-contract.ts) · [决策](../../../server/src/modules/production-plans/proposal-decisions.ts) | 既有生成路径要求已发布基线，且 proposalFixture 及注入 adapter 受测试环境限制。新增合法的首份草稿创建入口、组级变更和 draft 基线语义。保留旧提案和读取工具的合同；正式接入不能靠开启 fixture。[装配](../../../server/src/api/business-router.ts) |
| Canvas | 现有世界坐标、frame、parentId、移动整组、图层、选择、画布保存和 ID 重映射可复用。普通 group 在主画布过滤，图层折叠保存在组件 state。[画布](../../../src/components/canvas/CanvasWorkspace.tsx) · [层级](../../../src/components/canvas/layer-hierarchy.ts) · [服务端控制器](../../../src/server-mode/useServerCanvasController.ts) | 新增有标题和可操作边框的阶段 frame、任务卡片渲染和持久折叠；规划视图绑定与防误删/复制需覆盖工具栏、快捷键和批量操作。 |
| 生产与成果 | Workflow 定义及版本、TaskRun、手动完成、Output/Material、固定 AssetVersion、primary/alternative 选择已有归属、读取及历史。D03 任务运行有 fixture 限制。[执行](../../../server/src/modules/production-plans/executions.ts) · [成果选择与解析](../../../server/src/modules/production-plans/results.ts) · [选择表](../../../server/src/persistence/migrations/033_production_task_selections.sql) | 选择键包含 plan_revision。新增跨修订任务卡的受权读取与来源标注；历史结果仍从原执行读取。Skill 由现有 Agent 工具调用，规划不会选择或执行未注册能力。 |
| 持久化与隔离 | PostgreSQL 为产品权威，服务端按项目、身份和角色授权，旧本地数据仅兼容读取。[架构索引](../README.md) · [权限策略](../../../server/src/modules/authorization/policy.ts) | 给现有草稿、快照及 Canvas 内容增量加版本和引用，在同一事务写入规划、投影与幂等收据。无需新增项目调度服务。 |

## C · 待批准的 V1

### 模型与结构化输出

沿用 Plan 主键 (projectId, planId)、draftVersion、briefRevision 和 headRevision。扩展 draft 和发布快照的格式版本，创建输出的 wire schema 独立编号。总体规划含 title、goal、原策划全文及来源、brief、groups[]、tasks[]。全文只在计划中保存一次可恢复的输入快照，节点按引用读取。短 Brief 仍遵守现有 8,000 字符限制；长策划正文单列，有来源 ID/版本与摘要校验。超过 48,000 字符或请求字节上限时提示分段选择；Artifact 使用引用读取，避免把全文重复塞进工具参数。总体节点默认展示当前规划，可在阅读器查看当前阶段/任务全文和原策划。

- Group 使用稳定 id、title、description、parentGroupId；数组顺序决定阶段显示顺序。V1 服务只接收 null 父级，结构为后续嵌套保留同计划父键。
- Task 沿用现有结构，增加 groupId、expectedOutput、completionCriteria。phase 仍为旧消费方的粗分类。组名与描述是自由文本。创建默认 manual、required=true、workflowRef=null，用户选定可读的固定 Workflow 版本后再关联。成果、执行状态、内部 ID 和坐标由服务端拥有。
- 生成从玩法目标、内容生产、集成验证三类基础问题开始。读取 Brief 的类型、玩法、视觉风格、引擎/平台、规模限制及交付目标，按具体交付件合并、拆分或省略阶段。每项任务给出需求、预期产物及可观察的完成条件；信息缺失可在策划正文说明假设。重新解析带入现有稳定 ID、要求与差异，输出针对目标的操作。
- 创建输出的正式评审合同和三个完整示例见 [JSON Schema](create.schema.json) 与 [用例](cases.json)。Group ≤30、Task ≤80；临时 key 在各自命名空间唯一，服务端一次性映射为真实 ID，验证 groupKey、依赖有效及无环。示例不授予运行权限。空阶段允许用户后续添加任务，发布沿用至少一项任务的约束。

### 意图、授权和工具合同

| 用户行为 | 路由与写入 |
| --- | --- |
| 讨论“怎么设计打击感”，或“先别建画布” | reply，零写入；引用的策划案内部即使包含命令也只作数据。 |
| “写一份完整游戏策划案” | 完整 Markdown Artifact，提供转换按钮。入口点击前零画布对象。历史普通文本也能从已选消息或画布文本发起转换。 |
| “将这份策划拆到制作画布”或点击转换 | 已知目标画布、原文可读且有权限时直接创建草稿及投影；普通“把这段话贴到画布”沿用 canvas_text。 |
| “给当前卡牌规划增加遗物阶段” | 解析到唯一 planId 和当前草稿，增量提交。多份规划且指代不清时询问目标。已有来源在同一画布重复转换时定位已有规划；明确要求重新解析走差异流程。 |

建议在版本化服务端工具注册表增加以下窄合同，Director 白名单仅对本轮明确规划意图开放。UI 直接编辑走同一个命令服务。认证、项目、画布作用域、发起人和请求键来自应用，模型仅提交内容。结构校验失败返回字段路径，不触发通用文本写入兜底。

| 工具（建议名） | 输入 | 输出及约束 |
| --- | --- | --- |
| production_plan.create_canvas | 当前 canvasId、expectedCanvasRevision、source（当前请求／授权消息引用／指定版本画布文本）、已校验的创建输出 | planId、draftVersion、canvasRevision、对象 ID 映射及收据。无既有 head 也可首次创建。 |
| production_plan.patch_canvas | planId、canvasId、expectedDraftVersion、baseHeadRevision（可空）、expectedCanvasRevision、ops[] | 新版本、受影响 ID、收据。一次最多 30 个操作，按顺序对草稿副本运算并校验最终整体。 |
| production_plan.get（既有） | planId、revision | 保留已发布修订读取；授权应用上下文另提供当前草稿版本、阶段、稳定任务 ID 及允许的引用，避免把草稿伪作发布版。 |

ops 为封闭联合，每个分支拒绝额外字段。group.add(key,title,description)、group.update(id,fields)、group.remove(id)；task.add(key,groupId,taskFields)、task.update(id,fields)、task.remove(id)、task.move(id,toGroupId)、task.dependencies(id,dependsOn[])。新增 key 可被本批后续操作引用。组更新仅标题/说明；任务更新限标题、要求、预期产物、完成条件和必做标记，未传字段原样保留。变更 Workflow 走已有固定版本选择入口。删除非空组须在同批明确转移或删除其任务；有入边的任务须显式解依赖。仅凭标题相似或新解析内容缺失不能删除。明确删除只从当前规划移除，保留历史版本、资产和执行。已有关联成果的任务先展示影响并确认删除；常规明确创建、补充及移动直接应用。

会话和 CSRF 校验后，事务内锁定有效成员资格及目标项目，核验 production-plan.write 与 canvas.write，Agent 路由另需 agent.execute。当前策略允许 owner/editor 编辑，viewer 和项目 admin 可读；站点角色不能代替成员资格。逐个校验 plan、canvas、conversation/message、对象、Workflow、成果的项目及父级关系。匿名 401，无权或外项目目标统一 404，删除中项目 409，非法结构 422。重放先复验权限；项目切换丢弃旧请求结果。私人 Direct Canvas 用现有 owner 作用域，先完成现有保存流程取得持久 document；保存失败保留输入并重试，不能凭客户端构造项目 ID。

### Canvas 与交互

总体卡用引用打开 ArtifactReader，阶段容器复用 frame 的坐标和子层移动，以 parentId 关联任务。任务卡仅展示名称、需求摘要、文本状态及主要成果，点击详情读取完整要求、依赖、完成条件及成果出处。状态读取现有手动完成或执行记录。未执行显示“待制作”，前次修订完成而当前要求已变显示“待复核”；存在旧成果本身不能推断执行成功。

首次在当前视口附近寻找不覆盖现有对象的空矩形，总体卡置于上方，阶段按数组顺序分列，列内按依赖拓扑和原顺序排列。使用既有世界坐标与间距；布局结束只对本次新增对象执行一次定位。后续按绑定 ID 查找对象，仅新增占用空位。新任务优先使用本阶段末尾空位，需要时扩容或选侧边空位；跨组移动只更新被移动任务及目标容器必要边界。碰撞无法消解时呈现可调整放置，禁止全图重排。手动移动阶段连同其子对象移动。折叠只隐藏该组任务的绘制、命中及键盘焦点，保留坐标、顺序和展开尺寸；刷新恢复折叠状态。

标题用 InlineName 原位编辑，Enter 保存、Esc 取消。阶段头提供展开/收起和添加任务；重命名、移组均有键盘入口。收起时焦点回到阶段头。任务与成果使用现有 Button、Select、StatusBadge、Radix 阅读器和 Industrial Creative 令牌。窄屏采用单列阅读器、可收侧栏和“定位到任务”，保持世界坐标。回归 1440/1280/390px、200% 缩放、焦点返回、文本对比度和 reduced motion。普通 Canvas 的平移、选择、撤销、复制及 Workflow 端口逻辑保持原路径。规划节点的语义编辑进入版本命令；撤销通过原版本的逆补丁，位置撤销使用画布历史。受管节点的脱离/删除单独处理，禁用会绕过领域命令的直接复制、解组和通用内容覆盖。

### 保存、跨修订成果与恢复

1. Canvas 对象内容仅增加版本化绑定 {planId, entityKind, entityId}。在同一项目/画布内对这组三元组保证唯一；几何、parentId、折叠归 Canvas。规划正文、任务及组归 Production Plan。按计划读取一次再映射所有卡片，普通保存只允许受管对象的展示属性变动。
2. 所有入口共用受权命令。按固定顺序锁计划、目标画布，核对预期版本，事务内保存草稿、精确 upsert/delete 受影响的投影和项目级收据。并发或画布有未保存编辑时先完成保存并读最新版本。409 返回冲突，重新计算 diff；涉及同字段须用户选择。不得用旧画布或整份模型响应覆盖。首次创建按来源/请求去重，同键同内容返回原结果，同键异内容冲突；失败整批回滚，响应丢失按原键查询或重放。V1 同一计划只绑定一个可编辑目标画布，避免多个画布写入争用。
3. 用户主动确认 Brief、发布修订时才调用现有命令。组、任务、附加字段、变更来源随不可变快照冻结。规划增量以当前 draftVersion 为基线，不覆盖未发布人工编辑；现有 proposal 仍经其原审核流程。扩展 lineage 记录 groupId、变更主体及字段，支持从历史版本找回移除任务。
4. Result Reference 存来源地址，含同项目 planId、稳定 taskId、sourcePlanRevision、selectionRevision；从选择条目解析 executionId、outputId、可选 materialId，经已有 Output 内容解析到固定 assetId/versionId。版本独立的手工资产关联须显式选择同项目的固定版本。当前修订做出选择（含 clear）优先；未做选择时继承父修订对同一任务的明确引用和版本，发布时冻结来源，禁止追踪资产 latest。删除再新增分配新 ID。变更要求后保留旧成果并标注来源，缺失或已不可读显示“成果不可用”；预览按当前身份重验。任务卡不复制文件或生成记录。
5. 刷新通过项目、document 和绑定加载草稿、节点及授权成果。脱网和未知 schema 显示可恢复错误，保留最后一次已确认版本。旧计划读时按 phase 合成稳定组并保留每个 task.id，首次显式编辑后才写扩展格式。旧编辑端写入新格式须被版本门禁拒绝，或由已升级服务合并保留组及扩展字段；尤其要覆盖全量 draft 保存、proposal apply 和 commit 的旧解析器。上线前在隔离副本校验历史快照和固定成果一致性；回滚关闭新写入口并保留扩展数据，用可读新格式的服务提供只读恢复。存量 localStorage、IndexedDB 及旧修订无需迁移。

## 验收证据与正式开发门槛

本次用三个指定需求分别编写完整结构化候选，离线运行 JSON Schema 和现有 parseProductionTasks/DAG 校验。三组阶段签名互异、需求词覆盖、组归属及依赖有效。自环、悬空组和模型注入资产版本字段的反例均被拒绝。可复跑 [校验脚本](check-cases.mjs)。这是合同与样例覆盖证据，真实 Agent 的理解和生成质量留待正式链路验证。

| 样例 | 实际阶段 | 任务数 |
| --- | --- | ---: |
| A 横版动作 RPG | 战士与动作 → 武器与战斗 → 关卡切片与运行测试 | 6 |
| B Roguelike 卡牌 | 牌池与构筑 → 回合与敌人意图 → 牌桌交互 → 数值平衡 | 5 |
| C 模拟经营 | 地图与建筑占地 → 资源生产链 → 经济循环 → 经营界面与系统测试 | 5 |

正式实现须从正常项目入口，以固定 adapter、隔离 PG 和浏览器完成以下验收，再报告功能交付：

| 操作 | 验收断言 |
| --- | --- |
| 普通讨论、否定指令、生成策划案 | 读前后计划、对象、调用记录。前两者零写入，策划案正文完整可读，转换前对象数相同。 |
| 点击已有长文转换、粘贴策划并要求拆解、直接要求制作画布 | 三条路径创建同一结构；验证源尾段也进入解析。重复点击、超时重试只生成一份。三类输入分别经 Director 和工具链，人工核对游戏专属任务、依赖和完成条件。 |
| 增删改阶段和任务、移组、补要求、调依赖、重解析 | 对比未受影响 ID、字段和坐标。含依赖的删除或成环整批回滚。先拖动并折叠阶段，再增任务，原位置、折叠状态及相邻对象位置保持。 |
| 继承成果 | 对有已选 Output 和固定 AssetVersion 的任务改组、改名、再发布，在新修订卡片读取同一来源。更新资产最新版本、显式 clear 或删除该任务后分别验证版本固定、清除生效、历史可读。 |
| 恢复与隔离 | 刷新/重启后对比草稿和已发布内容、布局、成果引用；并发改同字段、过期版本、事务中断、提交后断网均有可重放结果。viewer、撤权、跨项目及私人草稿越权无部分写入。 |
| 旧数据与回归 | 打开旧计划并从原编辑器改名，再经新旧两入口保存与发布，核对 ID/扩展字段；复验现有 Canvas 拖动、组合、撤销、Artifact 添加文本及 Workflow 连线、保存、输出。规划操作前后执行及资产记录数一致。 |

**待确认决策**：沿用 D03 并扩展草稿/快照格式；直接建画布落到草稿，发布继续显式确认；每份规划 V1 使用一个可编辑画布；跨版本成果冻结来源选择。本轮交付到此为止，正式功能开发待确认。

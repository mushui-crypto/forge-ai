# Item55：配置读取生命周期定向调查

2026-12-01；Git fetch 与 GitHub main API 均为 `fc7bc02be9141159220e432dff9d6952d4d8902f`。PR120 `4c400462`（值身份）、PR121 `85e95d0b`（checkpoint 运行上下文）、PR122 `f8490151`（字节摘要，包含 PR121 祖先）均 OPEN，不能当作已合并 main。本调查独立于三个批次，不重做其实现。

## 声明、owner 与实际调用图

|变量与声明|解析、默认值与读取时机|实际消费者及不同责任|
|---|---|---|
|`FORGE_AI_ENABLED`，`.env.example` 默认 false|仅精确字符串 true 开启；worker 在请求内读取，adapter 持有传入 env 对象并在 dispatch 前及异步 beforeDispatch 后重读|Worker `/health` 的 configured、PUT admission、blocked error priority；TokenBoxAdapter 的模型可用性与派发准入|
|`FORGE_AI_MAX_CONCURRENT`，示例默认4|worker 启动快照，非法值回退1；adapter 动态读，非法值使 dispatchLimit=0，而公开 maxConcurrent 最小1|ModelSlots 的局部排队容量与 adapter 全进程 inFlight 防护，不是同一状态|
|`TOKENBOX_*`，示例及部署说明|`server/tokenbox-gateway.mjs:getTokenBoxConfig(env)` 已统一凭据、模型和 base URL 解析，不解释 AI enabled；worker 冻结启动结果，adapter 每次读取|Worker 健康/技能就绪及任务模型；adapter 实际派发与可用模型|
|`FORGE_PRODUCTION_BATCH_ENABLED`，pp-v11 acceptance 的显式 opt-in|缺失关闭；index 的 createForgeServer 启动快照；Director.submit 事务内即时读取|index → API routes/list capability、worker/coordinator 装配；Director → frozen productionTask 与 batch/task 身份和事务内容量/授权校验|
|`FORGE_KNOWLEDGE_ENABLED` / `FORGE_KNOWLEDGE_ALLOWED_ACTOR_ID`，示例 false/空|runner 启动时决定是否构造 adapter；`knowledgeAccessAllowed(actorId, env)` 每任务读取开关与精确 actor，空 actor 拒绝|runner 构造（含 options.knowledge 注入）→ 每任务相关性与 actor gate → directorKnowledgeContext；KnowledgeAdapter 自己拥有 provider/host 解析|

`server/src/config/env.ts` 已有 loadServerConfig、parseOrigins、isAgentTraceEnabled；其通用 booleanValue 遇到非 true/false 会抛错，不能替代上述容忍任意非 true 为关闭的 opt-in 合同。CORS fallback 已调用 parseOrigins，不再提取同一个 owner。非 process.env 读取同样纳入：adapter.env、getTokenBoxConfig(env)、knowledgeAccessAllowed 的注入 env。

## 实际行为基线

对冻结 main 的真实 Asset Worker 启动隔离子进程，使用真实 localhost HTTP、合法请求字节/SHA 与 metered job，不批准模型事件，预加载 transport 拒绝任何外部 fetch。矩阵：vision/image 各有无 × 开关缺失、空、false、TRUE、带空格 true、true × separation、multiview、历史 `game-ui-layer-extraction` 别名，共72个任务。核对 PUT 202、GET 状态/错误和健康响应；不把72个断言案例说成72个 Node test。

健康技能顺序保持 separation → multiview → reconstruction，不能用共享 assetSkills 原始顺序替代。enabled=false 时仍返回已配置技能目录而 configured=false。错误优先级为 disabled → vision unconfigured → image unconfigured；仅 LLM 配置允许 separation，但拒绝 multiview/历史别名（ASSET_IMAGE_UNCONFIGURED）。无凭据且开启为 ASSET_VISION_UNCONFIGURED。开启且配置完整的 metered job 能进入非 blocked 状态，随后取消；外网 fetch 由 fixture 预加载拦截；stderr 未见标志不构成尝试次数统计，不据此主张调用次数为零。IPC 修改同一子进程环境证明 enabled 动态生效、凭据保持启动快照；并发改为0不改变 health configured。

adapter 独立基线验证四类非法并发（0、负数、非数字、小数）、默认4、env 凭据变化和 beforeDispatch await 后撤销 enabled：拒绝 disabled，fetch调用0。knowledge 基线15组 flag/actor 矩阵，加真实 runner 构造：启动关闭后打开，已有 runner 不新增 adapter；启动开启后换 actor，旧 actor 立即拒绝；注入 adapter 构造后仍由直接调用 knowledgeAccessAllowed helper 得到拒绝；这不是实际任务级撤销证明。实际同一 Runner 的任务级撤销由下节新增集成用例覆盖。未调用数据库、知识桥、SSH、本地私人知识源或模型。

既有测试来源：asset-skill-concurrency-queue/direct-asset-skill 的真实 worker fixture；p09-d-model-safety 的 disabled/invalid/shared capacity 合同；director-live-stream 的 availableModels；p085-d-agent-api 与 g03-b-knowledge 的 actor/知识合同；pp-v11-batch 的正式批次合同。本轮未重跑这些 PG/S3/浏览器整套，不升级历史证据。

## 两方案与 Deletion Test

方案 A：统一为 loadServerConfig 的启动快照并让 health、admission、adapter/Director 共用。否决：实际 worker 变异把三次 enabled 判定替换为启动快照，原基线在动态开启时得到 ASSET_PROVIDER_DISABLED，而期望 ASSET_VISION_UNCONFIGURED，exit1。用 adapter.availableModels 替代 health 还会把非法并发与动态凭据状态强加到启动模型快照。知识构造与逐任务授权同样有动态 actor 反例。Batch 删除 Director 即时 gate 会失去事务内撤销防线；本项为静态调用图结论，未声称实际 PG 批次动态撤销已测。

方案 B：保留读取时机，只把 true 比较抽成公共 helper，或把 health/技能目录/errorCode 包装进另一个能力对象。行为可以保持，但所有业务判定仍需保留：health 不依赖 image 完整性或并发、技能目录独立于 enabled，admission 按 skill 判断，error priority 必须独立存在；Batch 两处装配/事务检查都不能删除。新增 owner 只转发一行表达式或给一个 worker 包装其不同投影，没有足够完整删除收益。知识构造借用 knowledgeAccessAllowed(配置中的actor) 仅可删两行局部变量，不能删除逐任务 actor gate；不把这个微小改写包装成高价值完整迁移。

本轮两个优先候选与后续知识候选均暂缓，保留全部实现、动态读取与别名/顺序合同。不统一 AI 全局并发与 worker 局部排队，不更改产品语义；若未来希望 health 报告可派发性或所有开关启动后不可变，需要单独产品/运维合同。

## 覆盖与后续

重复读取普查的其余节点：AGENT_RUNTIME_ENABLED 为启动 worker 与 API 非test即时拒绝；TOKENBOX_MAX_OUTPUT_TOKENS 为 adapter 通用正整数与 Director 按4800/16384预算封顶（安全整数），不同约束；DIRECTOR_SEPARATE_CONTENT 为 plan/reply 两阶段选项；NODE_ENV 为配置/测试/媒体隔离边界。仅静态分类，不代表完成这些候选的行为基线或全部配置治理。知识 provider/host 的构造配置与桥进程每次传入 root 的边界也尚未完整调查，作为后续范围保留；未调查项不标无价值。

私有可复现脚本与JSON/失败日志保留在 `/tmp/forge-config-evidence`（worker-probe、adapter-probe、knowledge-probe、eager-worker 变异）；本页保存关键事实而不使仓库依赖该目录。Node24.18.0/macOS；无生产/付费请求、数据库变更或部署。本批新增长期集成测试而不改运行期实现，验证见下节。Item43 OPEN且暂停重复实验，Local退休否决、Item36不变。此前Notion只读基准身份/时间沿用415ac904-6c55-8112-a302-ec7d4092c985 / 2026-11-30 02:39:44UTC，本轮未新读或写Notion。

## 独立交付：同一 Runner 的运行期撤权回归

采用既有 p085-d-agent-api 真实 PG/HTTP fixture，不改变运行期实现。原 search/read、related、source unavailable、知识追踪不持久化正文用例全部保留；新增已成功检索的同一 Runner 在 allowed actor 更换、enabled关闭后各执行一个相关任务。按响应 runId 查询 task_runs=succeeded，按taskId唯一匹配模型请求；fixture模式确认知识调用数组未新增，模型input不包含knowledge自有字段、prompt无检索上下文，用户仍获得正常未检索回答。外层finally恢复环境变量。显式realReader路径保留原适配器断连配置，不以fixture空数组冒充真实调用计数；本轮未执行真实知识源模式。

选择完整集成回归而非仅helper测试：构造/注入与逐任务检查之间的缺口需要同一Runner执行来证明。删除固定请求数组下标，新增任务不再移动既有case断言；普通fixture的unavailable通过注入spawn失败确定性覆盖，保留显式realReader原路径。无新技能目录或配置owner。

PG16/Node24限定测试：现有整个p085-d-agent-api 1通过/0skip，含两个新增撤权场景（不虚报为两个独立Node tests）；知识adapter/临时目录桥合同14通过/0skip。删除runner的knowledgeAccessAllowed(job.actor_id)变异使新增无检索断言实际失败exit1，恢复原源码字节后验证；未删除运行期授权。初始null断言由独立PG复审证明错误，改用Object.hasOwn检查省略字段；该失败证据保留，不把调整期望称为实现修复。

最终fixture模式复测1/1通过、0skip；知识合同14/14通过、0skip，合计15个Node测试（72组HTTP矩阵另记、不重复累加）。npm run lint通过（316脚本语法+ESLint），node --check、diff与文档链接检查通过。变更仅MJS测试和文档，未重跑typecheck/build，不宣称产品构建或远端CI已通过。临时PG端口54330已被其他Docker占用的启动失败保留，随后仅在自有cluster改用54339和专用forge_config_revocation库，未触碰已有服务。

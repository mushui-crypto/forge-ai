会话恢复后续：[25号PG基线](25-conversation-recovery-baseline.md)补齐24号未执行的三组测试与历史匹配/单调性缺口，24 pass/0 fail/0 skip；未迁移运行期或关闭其他未调查范围。

Post130 筛查增量见 [24-post130-screen](24-post130-screen.md)：orphan marker helper 无充分删除收益；会话 preview/历史关联仍待 PG 基线，其他未调查项继续开放。离线依赖恢复后 Worker 合同 8 pass/0 fail/0 skip，不代表全库验收。
[旧回复归属与 Reader 进程合同](26-reader-process-and-legacy-identity.md)记录反向歧义的历史写入边界、两个真实调用方迁移和前后各15项测试。
[批次派发的会话字段](27-batch-dispatch-session.md)记录 Director 实际消费字段、已删除的用户投影与隔离 PG 回归。
[素材会话切换与在途读取](28-material-session-transition.md)记录已复现的缓存竞态、回归与 Chrome 验证限制。

# 当前治理证据与剩余价值

[Item 72 制作计划收据、提案血缘与历史字节回归](35-production-plan-identity.md)

[ADR-033：云端导出下载的 60 秒截止时间与调用方取消](33-cloud-export-download-timeout.md)（本地待独立复审）。

## Workflow 文件大小显示（2026-12-01，基线 fc7bc02）

输入附件与已提交画布输出共用 [展示函数](../../../src/presentation/workflow-file-size.ts)。原来两套相同分支各自决定单位和舍入。让一个组件导入另一个组件会引入对方的 React 依赖，在展示层保留纯函数可以删除两个组件内的重复分支。缺失值、错误、加载提示和输出尺寸继续由各自组件决定；上传与资产列表按原合同固定显示两位 MB。

Chrome 分别挂载两个真实组件，用回环 HTTP 提供项目数据。旧版与候选在七个数值、缺失大小、预览失败和等待请求的场景中输出一致。单位切换先于舍入，1048575 和 1048576 字节分别显示 1024.0 KB 和 1.0 MB。字面值已加入默认单测。本批只覆盖这条 UI 规则；认证输入和 Button 样式仍按原任务池跟踪。

## Item55 / P1-5 服务 Worker 日志（2026-12-01，本地待复审）

基线 main `fc7bc02`，本分支仅删除 index 的六份相同错误序列化，保留调度/领域状态，统一到有界 worker error owner；[ADR-023、真实消费者、Deletion Test 与验收边界](23-worker-error-contract.md)。普通用例 8 pass / 0 skip，独立 PG derivative 集成 1 pass / 0 skip，两组同类事件互换各触发两项失败；三个变异被捕获，typecheck/lint/build 通过。无新增 Actions 配置；不代表整个 P1-5 完成，也不把 PR120–123 分支视为已合并。Agent 首轮延迟 500ms，后续固定间隔，先前立即首轮说法应以此更正。Item43 风险/暂停实验、Local 保留和 Item36 裁决继续有效；未调查范围仍开放。

## Item55 配置生命周期与长期撤权回归

[配置调查与真实行为证据](22-configuration-ownership-screen.md)：AI开关/Batch装配/知识actor准入按读取时机保留，统一启动快照由反例否决，浅布尔helper无完整删除收益。新增同一Runner真实PG/HTTP运行期actor/开关撤权回归，保留知识目录/别名、动态授权与既有用例；仅测试及文档，非配置迁移。PR120–122仍OPEN且main fc7bc02，本批不重复其实现。其他配置与任务池未调查项继续开放。

PR122 复审修复：显式纳入 PR121 `85e95d0` 的完整 checkpoint 防护作为祖先，两个批次与 CI gate 同时保留；组合验证46通过/零skip、typecheck/lint/build通过，待独立复审，未合并部署。

## Item56 Workflow 字节身份依赖闭环（基线 main fc7bc02）

[ADR、真实调用链、两方案与 Deletion Test](21-workflow-byte-identity.md)：三个 capture/read/export 消费者不再为原始字节摘要加载 staging 写模块，纯 owner 统一全部旧 mediaSha 调用方及 Workflow 两处同语义内联体，旧导出删除。Card capture 内部 runtime 闭包19→6，export20→13，content reader22→21；它们的配额/事务/媒体语义未合并。字面向量、真实旧/新PG/HTTP和图/真实loader守卫已验证，本分支独立待复审，不是main合并或发布。P1-2仅此切口增量，完整血缘未完成；P1-5 Agent固定轮询与共享退避合同不同，暂缓统一。Item43 OPEN并暂停重复实验、Local退休否决、Item36边界保留。

Workflow 429 的 Retry-After 从业务限流器到 HTTP 的旧缺口及字段修复见[限流合同与剩余范围核对](./31-workflow-rate-limit-http.md)。

## Item53 checkpoint Node 上下文（基线 main fc7bc02）

[实证、两方案、所有调用方与限制](20-phase09-checkpoint-context.md)：真实 D1 在无匹配 NODE_OPTIONS 下无回调仍 exit0，改选项恢复时旧版误复用；两个 checkpoint 入口增加 Node 运行时/启动选项摘要，拒绝缺失或不同摘要。P0-3 仅此子项，不重做 Item36，不新增全局零skip政策；PG preflight、业务与 suite skip 语义保留，C02-02 无 checkpoint。PR119 已合并；独立 PR120 的值比较迁移等待复审，本分支不重复其实现。Item43 开放并暂停重复实验、Local 退休否决保留。

## Item52 值比较解耦（基线 main fc7bc02，2026-11-30）

[ADR、十二领域增量筛选、Deletion Test与验证](19-value-identity.md)：repository identity与journal重复算法收敛为无IO叶子，14个消费模块全部直接迁移，删除旧定义/导出及五条Server/画布→Local helper直接边；其他serializer因字节/错误合同不同不强合。history实际已解析runtime闭包10→4，包含数据库与ID模块的间接边已去除，有传递闭包负例守卫；不外推整张画布或整个产品不依赖Local。

本地29项行为/Local/边界、1项新PG收据、4项既有PG/C4回归均零skip，typecheck/lint/build通过；viewer写入404曾被新测试误预期403，同一库/身份/资源/请求的原main与候选对照均404、画布不变、收据0，已修正测试而非产品。限定PG16/Mac，无浏览器、RustFS、Linux、生产或付费调用验收；等待独立复审。Item43仍OPEN并暂停重复实验，Local退休否决保留。

实际fetch main为fc7bc02be9141159220e432dff9d6952d4d8902f；Item47/PR116已合并2c3477f，Item51/PR119已合并fc7bc02，不重做。PR119精确merge run46286694194两个失败job均runner_id=0/steps=[]，annotation为付款/额度未启动，非CI绿；本批不rerun或改计费。Notion当前状态页可只读访问，但页首main1416a401与Item51待做落后于Git，读取身份/时间及限制见ADR。

## Item51 已合并（原实施基线 main 1416a401）

[多图部分结果持久化 ADR](18-agent-image-checkpoint.md)：取消/租约恢复候选51项PG实证未发现重放；继续多图交错发现首张candidate已提交后503/lease失效丢失已知requestId/usage，沿用现有Invocation输出格式与候选同事务修复。新增正向/cancel/expire/503/pause恢复防回归，unknown与收费政策不变；PR119已合并，不代表本批生产发布。P1-3恢复投影与P1-5关联链仅此切口增量，完整Provider/存储/计费链仍开放。

## 最新校准：main 8e88a9a（2026-11-29）

本次实际 fetch 核对 `8e88a9ae99c2a974b078e15347a59b9974b97431`；下文 fc218547 与“Item40实施中”仅为历史状态，由本节覆盖。读取 Items35/40/43/44/45/46 及其验收、独立复审附件；附件由 Items 承接，不把临时文件或机器矩阵作为仓库依赖。

- [PR112](https://github.com/mushui-crypto/forge-ai/pull/112) 已合并（6788c92）：本人私有 Output 保存与旧任务兼容已交付，本地限定验收完成；Issue80仍开放，不把交付等同已关闭或生产发布。普通项目、本人隔离、固定历史引用与旧任务继续执行合同保持；不放宽跨账号授权。
- [PR113](https://github.com/mushui-crypto/forge-ai/pull/113) 已合并（95ad030）：fixture缓存隔离及 optimizer 生命周期修复。[PR114](https://github.com/mushui-crypto/forge-ai/pull/114) 已合并（a63c69a）：键码及局部测试输入 owner 收敛。它们没有解释或关闭全部交互失败。
- [PR115](https://github.com/mushui-crypto/forge-ai/pull/115) 已合并（8e88a9a）：真实 PG/API/SigV4/私有 RustFS、派生与 MaterialThumbnail 的 Linux Chromium 局部实证；作者及独立各一次真实生命周期通过。默认180秒自然TTL旧链接403、新链接200；坏对象有界自动重签与 pointer 手动恢复有证。终态仅额外1300ms无请求，不能称整180秒终态零请求；retry也清预算，不能归因于 onLoad 单一因素。未覆盖生产S3、全部消费者/TTL、多实例或Mac/Windows真实链。
- Item35按缓存生命周期有限收口；Item43仍 Planned/OPEN：Mac hidden/focusout、Space keyUp/CDP与GET迟到、原board pointer超时未证明同因。保留原失败，Linux通过和正确键码不关闭这些风险。
- 精确main [Actions run 46260178014](https://github.com/mushui-crypto/forge-ai/actions/runs/46260178014) 因付款/额度未启动（runner_id=0、steps=[]），不是测试通过或代码失败；未重跑、改计费或部署。Item6原Done定义含上线，PR82合并不足以证明上线验收，不能误关。

### Workflow 提升素材的来源字段（2026-12-01）

以 `fc7bc02` 为基线。无论是文本还是图片，`commitPromotion` 都从同一个已提交输出创建资产或追加版本，再在同一事务写入素材引用和幂等回执。两处原来分别把执行、批次、输出、节点运行、尝试次数和模拟标志映射到领域字段。本次在事务内部映射一次；素材引用增加版本 ID，响应和回执增加端口与输出项下标。直接响应保留原字段顺序，两处持久化列均为 JSONB。

删除任一持久化记录都会破坏实际读取路径。`readTextExport` 逐字段核对引用和回执，`readCommittedInlineOutputs` 的文本提升投影按回执中的执行与输出 ID 查询，幂等重放返回回执快照。另一方案是让素材引用保存整个回执来源，会把端口和下标加入既有引用契约。保留两种记录形状，只删除重复映射。上传引用仍由上传模块写入。

原版和候选均用 PostgreSQL 17、真实 HTTP 对照首次响应、回执重放、引用精确字段及错误引用导致下载 409。Linux 上使用本地 RustFS 和测试解码协议 peer 验证输出卡的图片及文本创建、追加、重放和下载。该图片用例将已有开发隔离选项显式传给测试 API 子进程；未验证生产解码隔离。更改候选的端口字段映射会使新增的响应断言失败。

### 兼容与剩余价值边界（Items44–46）

AssetVersion轻引用、完整历史快照与多素材关联各有消费者。上传 linkVersion 与 Output promotion 在 simulation、引用元数据和状态上不同，Item45否决强合 owner/抽 INSERT；保留原字节、固定版本、跨项目授权及幂等收据，不制造迁移任务。该结论来自静态读取，未新增动态 PG/存储验证。

Item46顶端R2及独立复审覆盖撤回R1原285行S：executePlan/startConfirmed包含既有Run恢复，原211行相关候选撤回；剩余Agent方法仍有消费者，prototype叶集需要空壳或扩大共享画布修改面，收益不足。本轮可实施删除集为空，保留全部当前pending、Run恢复及数据；测试自引用不是永久产品需求，也不是删除许可。该否决不等于全部Local治理完成。

Item44其余未调查任务继续按下表保留，不自动划为无价值，不虚构完成率、整个goal完成或唯一剩余。688节点/4628边仅是指定解析器直接边快照；runtime SCC0不证明传递依赖、动态执行或安全。新增静态核查不能称动态全过。本次只更新文档，验证相对链接与 diff；未跑昂贵产品整套，不升级任何历史结果为新head通过。


历史校准（以下保留原时点）：2026-11-29，源码基准 main `fc2185470d22d73dff1bf8e001ec3503b7f383d1`，本轮 fetch 与 GitHub PR 查询核实。职责 owner 指模块而非未经确认的个人。已核验只表示指定合同有证据，局部不代表整个领域完成，未证明不自动生成重构任务。未部署、合并或调用付费模型。

## 实际交付

[PR93](https://github.com/mushui-crypto/forge-ai/pull/93) 至 PR108 以及 PR110 已合并；PR109 已于2026-11-29合并（fc218547），图片读取失败预算为已合并实现；精确main CI因账户付款/额度限制未启动，不能写完整验收Done。93执行读取、94历史盘点、95 runner/语法、96导出、97工具输入、98资源HTTP、99分页、100上传、101Trace、102Canvas Output、103信号退出、104依赖门禁、105 PG preflight、106 CORS、107 UI文档、108日志路径安全、110 batch fixture CORS分别是局部交付。合并不是生产发布证据。各批 ADR 见本目录 04–16；历史 README 和 inventory 01–03 不可当最新统计。

## 十二领域

|领域|权威 owner 与实际消费者|机器合同/证据|判断及限制|
|---|---|---|---|
|UI设计系统|components/ui、tokens 与业务 CSS；ServerModeWorkspace/Canvas|modal-component-guard；Item34真实登录组件浏览器fixture|局部；品牌Button替换改变高度/字重/布局，不能按类名重复删除；全页面键盘窄屏未证明|
|业务领域|PG domain repositories；Workflow read-model、Production plans/results、Agent|workflow-execution-read-model.test；E04/batch合同|局部；通用Review写API unavailable，Production批准与Agent计划评审不同|
|API契约|business-router及resource/trace/canvas-output handler；apiClient|inventory08/11/12边界与行为fixture|局部；中央事务/授权不属于子handler，未证明全路由schema统一|
|状态数据流|state.ts、CanvasOutputRepository、OutputCardRepository；scheduler、OutputCards、Canvas|Item31最终132 pass/0 skip（历史隔离PG证据）|局部；Execution、Job lease、slot、人工采用和Card draft是不同事实；不合并owner|
|数据访问缓存|PG/S3事实、material-preview与upload-controller投影；缩略图与上传UI|item23/24；Item35坏对象6次错误6次签名复现|局部；PR109实现已合并、完整验收未证，签名TTL bearer边界保留；跨tab恢复未证明|
|配置环境|server config/env、composition root；HTTP/storage/runtime|storage CORS owner合同及PR106/110|局部；公开变量白名单/全产物密钥门禁未证明，不凭未知新增抽象|
|错误重试|各domain error与provider outcome；API catch、worker、上传恢复|取消/unknown合同；PR109已合并实现|局部；unknown不能自动replay，浏览器transport与server adapter语义不同|
|日志可观测|http request局部metadata、trace owner；HTTP catch/finally与trace UI|PR108路径隐私负例与inventory16|局部；请求日志不等于安全审计/usage ledger，保留政策不是当前阻塞|
|权限身份|Identity/Membership/Authorization；HTTP、worker重新校验|C1–C4 PG合同；Item38边界核实|局部；Membership读拒绝没有统一security writer，但未找到已批准全事件政策，不能报既定违约|
|命名目录边界|composition root/shared纯合同；UI与runtime消费者|item29-dependency-snapshot.test + --check，CI接入|已核验直接语法边；传递依赖/执行字符串未证明，纯搬目录关闭|
|公共基础设施|shared/export-file-builder、agent-tool-input；7导出消费者及4工具输入模块|export/input独立fixture、负向导入guard|局部；旧helper/predicate已删；registry执行与provider保留安全差异|
|测试构建开发工具链|package scripts、CI checks、phase09 runner；PR/本地/Linux入口|PR95/103/105；Item36选定CI缺PG负向exit1/skip0|局部；选定preflight无exit0+skip漏洞；全套Linux不是当前CI必验证明|

## 七工程属性

|属性|权威实现/消费者与门禁|判断|
|---|---|---|
|SSOT|PG repositories→read-model/UI；分页与上传单owner fixture|局部；独立领域事实不能强制合一|
|canonical implementation|shared export/input→Local及server；独立内容/导入测试|局部；已删除旧体，不外推全仓|
|deep modules|execution read-model→API隐藏legacy输出；cursor/兼容合同|局部；handler搬文件本身不证明深模块|
|高内聚低耦合|shared纯合同→双端；item29生产值边门禁|局部；类型SCC与兼容图保留|
|局部修改|resource/upload/trace owner→真实调用方；定向fixture|局部；全仓变更传播成本未测|
|删除优先|export/input/runner真实旧体删除；边界fixture防回归|已核验这些切口；单点无删除收益候选关闭|
|机器约束|CI→dependency fixture/check、lint与PG preflight|局部；不宣称全程序分析或全领域验收|

## 当前依赖证据与限制

历史627d456基线 `node scripts/item29-dependency-snapshot.mjs /tmp/item39-dependencies.json --check` exit0：675节点、4540引用，2791 internal、1290 builtin、391 external、54 asset、9 computed、1 unresolved-local、3 unresolved-bare、1 outside-inventory；diagnostics0，已解析runtime SCC0、type SCC2、combined SCC3、跨层157。数量是引用而非独立调用方。

方向为 UI→API/窄Port→HTTP→授权/领域服务→PG/runtime/storage/provider；双端可依赖纯shared合同；Local/IndexedDB仍限兼容回归。禁止UI直接server/pg/S3与server直接Local service/database值边由现有门禁约束。未解析包括容器/app/node_modules/pg、模板cc/phaser、JSON schema、computed表达式；脚本执行字符串、自定义wrapper、eval、第三方loader与传递包数据流不完整。详细分类/历史修正见[item29](item29/README.md)，以其顶部修正覆盖旧段落。无运行时环仅限已解析图。

## 任务池裁决与下一批

关闭候选而非关闭领域：Item31取消统一helper因现代路径已同owner、legacy/API错误与startedAt合同不同而关闭；Item34仅Button类名替换无安全删除收益关闭；Item36选定PG preflight已直接失败，新增summary工具关闭；Item37通用Review/Production合并与selection/review再次提取关闭（后者已委托同owner且有真实兼容消费者）。Item38新增Membership审计政策仅未来决策，不制造当前阻塞。Local保留期限、通用Review开放、多角色会签、部署拆分同样仅未来选择。

### 原任务池逐项处置（本轮修订）

下表区分已交付子项、证据否决、未调查与政策；未调查不等于没有安全价值。

|原任务|当前处置与依据|仍开放的具体范围|
|---|---|---|
|P0-1 Execution ownership|局部交付PR93 read-model；Item31取消helper证据否决|跨域恢复与所有旧reader尚未全查；本轮不追加删除|
|P0-2 Local封口|[产品入口守卫与兼容契约](product-entry-local-boundary.md)：Item29 检查产品入口至已知 Local 写入模块的整条引用链，构建产物验证旧模式参数|显式测试与迁移能力保留；其他写入口和封存期限仍开放|
|P0-3 测试矩阵|PR95/103/105局部交付；Item36仅选定preflight新增summary否决|其他入口、环境fingerprint、exit0+skip历史resume责任仍开放，适用必验层级属政策|
|P0-4 导入边界|PR96/97/104局部交付，直接边check通过|执行字符串/传递图未证明；纯搬目录否决不覆盖这些限制|
|P1-1 schema/error|Item32显示HTTP envelope与provider error刻意不同|全API字段重复映射未调查；不等于全部否决|
|P1-2 lineage|Item31确认slot/Card/Canvas不同事实，不合并owner|Workflow 提升的引用与收据字段见上节；其余 AssetVersion/Material 来源仍待核实|
|P1-3 recovery projection|Item31仅取消/managed output关键链局部核验|Agent与Workflow全部恢复消费者/读投影未调查，unknown不重放合同保留|
|P1-4 Review|Item37两候选证据否决，selection已委托同owner|开放通用Review/多角色会签属未来政策，不是当前阻塞|
|P1-5 observability|PR108日志路径安全已交付；Item32 usage SSOT属政策|Worker/迁移/storage全关联链未调查；不宣称全logger完成|
|P2-1 conversation|本轮定点读conversation-repository，仍有legacy_candidates及reply兼容读取|完整写入/恢复/preview/checkpoint消费与可删除性未调查；消息可见性改变需决策|
|P2-2 Production|Item37生命周期与批准合同局部核验，PR110修fixture|跨域所有直接写入未调查；独立生命周期不构成重复收益|
|P2-3 Linux发布门禁|已有Linux入口及局部隔离验收报告|全套本轮未跑；是否required workflow属运维/产品政策|
|P2-4 依赖构建门禁|本轮未重跑audit/bundle/checksum|当前风险/阈值/例外未调查；release gate级别属政策|

usage ledger在Item32中明确权威待决策，本轮未追踪所有读写；conversation只读了SQL兼容选择片段，不能据此删legacy；恢复仅沿Item31指定链核实，不能代表Agent所有恢复；Item36选定CI无resume不能外推历史runner。本轮现读phase09-regression.mjs仍按entry.exitCode===0跳过checkpoint，记录skipped但按exitCode退出；这是现有合同事实，未证明某项适用必验被错误认证，也不将其关掉。

### 已合并切口与当前下一批

[PR109](https://github.com/mushui-crypto/forge-ai/pull/109)已合并至fc218547：material-preview hook与MaterialThumbnail真实消费者的有界失败恢复及父级交互修订已进入main，详见[Item35 owner及验证限制](15-image-read-recovery-owner.md)。不再作为待实施候选；其组件HTTP/Chrome报告不是PG/RustFS到期签名或生产验收。精确main CI run 46230651902因账户付款/额度未启动，非代码测试失败，也非完整验收Done。

当前一项实施中的下一批：[Issue80](https://github.com/mushui-crypto/forge-ai/issues/80)仍OPEN。冻结main触发链为私有草稿→useProjectWorkflowNodes.save→POST canvases/:canvasId/workflows→business-router scopedWorkflow归一→canvas-authoring managed检查→requireProjectCanvasOutput SQL排除canvasDraftOwnerId；这是UI允许发起但持久层404的已知缺陷。Owner已批准私有本人隔离行为，Item40正在独立实施，不再等待重复产品确认；尚未交付/验收。收益是消除此保存失败，验收仍需原W02/W03、账号隔离/来源固定版本/历史数据及普通项目W01，不能直接放宽跨账号授权。本批未改产品或重现浏览器。

未选额外任务：未调查范围仍按上表保留，不能声称无价值或自动派生无限重构；Item31/34/36/37/38仅关闭各自受审切口。

### 合入main后的证据边界

本批常规merge保留main所有产品、脚本和CI增量，冲突只涉及inventory README，未自行编辑产品或CI。旧完整本地CI证据冻结于a4fccc0，其基础产品树来自627d456；它不能证明新增PR109 hook、消费者、样式及两个浏览器测试已经通过。旧证据仍可作为未变测试/源码的历史基线，不能转记新head完整通过。新head仅运行文档链接/diff及依赖门禁；PR109产品新增浏览器合同本轮未跑，具体退出码与冻结head见本批报告。Actions仍为账户额度阻塞，不刷远程重跑、不改计费或分支保护。

## 素材展示链接的读取策略

素材列表打开文件与资产版本打开关联文件现在使用 `material-preview.getMaterialDisplayUrl`。两个入口原先各自选择相同的请求顺序。将选择放回现有签名链接读取模块即可移除两份分支；在 UI 中继续分别选择 variant 会使两处都需要了解衍生图状态。画布仍通过原图接口读取。关联文件的内联文本、远端文本读取和关闭弹窗后的结果丢弃由该入口负责。

定向回归 `node --test scripts/material-display-url.test.mjs` 覆盖衍生图状态、请求异常、原图读取、签名缓存和会话切换。以两个入口的实际回调在相同 fixture 下执行，改动前后 24 组请求顺序和结果一致。此项收口于展示链接选择，跨标签页恢复仍保留在缓存任务池。

## Canvas 资源选择器的分页

[既有性能合同](../../performance/perf-01-resources.md)规定 Canvas 资源列表按游标读取并缓存 20 秒。在基线 `fc7bc02` 的 Chrome 中，首屏 50 条文本、下一页 1 张图片时，项目资源侧栏没有加载入口，工作流图片选择器显示“项目中暂无图片资产”。直接调用 hook 已返回的加载方法仍没有发出下一页请求，因为该回调捕获了首屏到达前的空状态。

游标、页投影、并发控制和缓存沿用 `useCanvasResources`。侧栏、替换图片弹窗和工作流图片选择器按需请求下一页，继续由各入口决定哪些资产可选。自动遍历全部项目资产会增加打开弹窗时的请求量。两页共享一份行映射，继续接受 `items` 和历史 `assets` 返回形状。刷新定时器唤醒读取者后按当前快照的时间判定，以免首屏计时器删除后续页。

`node --test scripts/canvas-resource-pages-browser.test.mjs` 使用隔离 Chrome、真实组件和受控 API 数据，覆盖第 51 条、固定版本、失败重试、项目变化、Local 入口及两个读者的缓存到期。临近首次到期追加后，在第 20 秒保留 51 条，在新快照满 20 秒后重新读取。实际数据库、对象存储和跨账号会话的读取边界仍由各自的测试负责。

## 证据来源与验证范围

核读 /tmp/item28-audit.md、item31-state-owner-audit.md、item31-cancellation-baseline.md、item34-ui-browser-baseline.md、item35-resource-cache-audit.md、item36-test-responsibility-manifest.md、item37-review-production-owners.md、item38-auth-boundary-map.md最终追加段；临时报告不是长期仓库依赖。本页保存其关键裁决：Item31最终132/132；Item37原缺URL失败及后续隔离Linux E04/batch 3/3、无skip（PR110固化fixture）；Item34仅真实组件+API fixture，不是生产登录；Item36负向不是PG正向重测。历史D1/Linux与生产记录各自按原环境/跳过限制，不升级为本轮通过。

本轮仅文档与依赖快照，具体文档检查和PR CI结果见交付报告；未重跑数据库、浏览器、媒体或全套Linux。原package-lock.json修改保留且不入提交。

非缓存 API：登录会话读取已完成一批，见[字段与回归证据](./29-authenticated-session-fields.md)。下一候选为 Workflow 的事务内会话校验；须先区分是否锁住用户行及挂起用户的行为。
Workflow 的两处幂等查找已收敛到持久层同一事务步骤，保留两次实际复核；[调用方、删除检验及 PG 反例](./30-workflow-job-admission.md)。取消任务及通用身份锁不具备相同合同，本批保留独立实现。
[ADR-032：三条 HTTP 分支的 JSON 对象解析、基线与剩余范围](32-request-body-parsing.md)（待独立复审）。
[ADR-034：响应体中断、写入收据与本阶段暂缓依据](34-json-read-interruption.md)（本地待独立复审）。

审计 75 的画布候选已完成本地实施，待独立复审。两个入口在 pending 时拒绝编辑，成功刷新各重绑一次，修正项目读取失败仍重绑的路径。[ADR 与浏览器回归边界](workflow-canvas-refresh.md)。

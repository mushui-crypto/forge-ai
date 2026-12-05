# ADR Item52：值比较从 Local 仓储中解耦

基线为 PR119 合并后的 main `fc7bc02be9141159220e432dff9d6952d4d8902f`（2026-11-30 fetch 核实）。本批是现有算法的完整消费迁移与重复删除，不改变数据格式、授权、产品入口或持久化 owner；等待独立复审，不代表已合并或部署。

## 调用方、状态与问题

`src/infrastructure/repository/shared.ts` 原本同时导出 `stable/same/isObject` 和数据库、ID 分配、锁、收据工具。Server Canvas PATCH 只需要 `stable` 计算 CanvasDraft 收据摘要；Canvas history、保存差分、发布后几何 rebase 和两个 controller 只需要纯值判断，却因此引入 Local database/identity/validation 图。`operation-journal.ts` 又拥有一份逐字符相同、只改函数名的序列化递归。

状态仍由原 owner 管理：PostgreSQL 保存 CanvasDraft 收据与云端画布；Local repository/journal 继续管理 IndexedDB 兼容记录；React controller/history 管理本地编辑、历史和待保存快照。纯值 identity 不保存状态、不进行 IO、不负责通用校验，也不决定何时重试、提交或回滚。

## 两方案与 Deletion Test

|方案|真实收益与删除目标|语义与裁决|
|---|---|---|
|A：共享现有 repository identity，迁移全部消费者|删除 repository/shared 的 stable、same、isObject 定义与导出；删除 journal 的 canonical 递归；删除 Server API 和四个画布模块对旧 helper 的直接依赖|采用。只增加一个有14个消费模块的无依赖叶子；不保留旧 re-export、不新增转发层|
|B：把所有 stable/canonical/stableJson 统一为一个 JSON/hash 工具|可删更多名字相近的实现，但影响 PG 比较、Workflow snapshot hash、Production lineage/命令收据、Local Service 错误合同|不采用。domain-repositories 使用 localeCompare；Workflow hash/read-model 用词典序和 null fallback；Production 使用 JSON replacer/toJSON 与数值键枚举；Local Service 拒绝非有限数及非普通 JSON。名字相近不等于相同字节，不能改变历史摘要或强行合并|

删除旧定义后，原有 Local journal/repository、Canvas history/save/rebase 与真实 PG/API 测试仍通过，说明旧体没有独立行为职责。把新叶子暂时替换成空导出，typecheck exit2，14个真实消费者缺导出而失败，证明没有旧 fallback 或浅转发；随后恢复原文件。再临时删除 key sort，独立字节与差分测试 exit1，旧基线测试仍通过，证明测试能发现实际语义漂移；恢复后工程检查通过。两个反例只在本 worktree 暂时变更并已还原，不进入生产实现。

## 完整迁移与依赖收益

新 owner 为 [`src/shared/value-identity.ts`](../../../src/shared/value-identity.ts)。直接消费模块共14个：

- Server `api/business-router.ts`。
- Canvas `canvas-history.ts`、`canvas-save-changes.ts`、`useServerCanvasController.ts`、`app/providers/useCanvasController.ts`。
- Local `asset/canvas/export/project/review/task/workflow-repository.ts`、`repository/shared.ts` 和 `operation-journal.ts`。

`isObject` 也迁移其两个调用方（history 与 canvas repository），否则 history 仍会通过旧 helper 引入存储图。没有只换 stable/same 就宣称完成。仓储仍需的数据库、收据和作用域 helper 留在原地；Local writer 退休的否决不被推翻。

用现有 Item29 解析器，对同一基线和候选的 internal/runtime 边做传递闭包：

|入口|基线模块数（含入口）|候选模块数|Local database/identity/repository/shared 是否仍可达|
|---|---:|---:|---|
|canvas-history.ts|10|4|由可达变为不可达|
|canvas-save-changes.ts|11|5|由可达变为不可达|
|business-router.ts|119|114|由可达变为不可达|

history 最终闭包仅为 history、canvas-mapper、canvas-hierarchy、value-identity。计数只针对解析器可解析的运行时模块；类型边、脚本执行字符串、包内动态数据流和全应用其他兼容依赖不在此结论内。不宣称整张画布或整个 Server Mode 已摆脱所有 Local 代码，也未测包体、内存或响应时延收益。用户既有保存/撤销/引用/发布冲突行为保持；开发者与 Agent 不再为纯比较穿过存储图，后续字节变更有同一 owner 和自动合同。

## 冻结合同与独立证据

保留原来的 own enumerable string keys、JS 默认字典排序及递归字节，不改用 JSON.stringify 对象 replacer、JSON deep equality 或严格校验器。非直觉行为同样保留：顶层 undefined 实际返回 undefined，`{missing:undefined}` 保留 `undefined` 文本；`[undefined]` 与空数组均为 `[]`，稀疏孔洞沿用 map/join；Date/Map 无 own keys 时为 `{}`；symbol/不可枚举/继承字段忽略；NaN/Infinity 为 null；BigInt、循环和抛错 getter 的错误继续透传。`isObject` 仍接受 Date、Map 与 null prototype，不改成“普通 JSON 对象”。这些不是新增的校验许可，也不用于迁移旧数据。

[`value-identity.test.mjs`](../../../scripts/value-identity.test.mjs) 同时对旧源码和候选执行独立字面真值，并对200份固定种子的嵌套值作差分/不变性检查。冻结 fixture 从精确 fc7bc02 的两个旧 owner 提取，journal 仅改导出名称，SHA-256 固定为 `65f6da90926369c057b11bab410b8678f5ae9b772eb2aac3b73affe4230231a6`；不是候选自生成的预期，也不被产品引用。

[`value-identity-receipts.integration.mjs`](../../../scripts/value-identity-receipts.integration.mjs) 使用真实隔离 PostgreSQL、Session、HTTP、授权、事务与 repository，固定字面 wire 独立计算 SHA-256；验证 key order 改变仍命中同一收据、payload 改变409、历史 JSON.stringify hash 收据继续可读、拒绝写入不改变画布、不新增收据。无 storage/provider 请求，缺数据库直接失败，非条件 skip。

新增测试首次误预期 viewer 写403，实际404；没有改产品来迎合测试。同一隔离库、viewer cookie、canvas、body、key，先加载 fc7bc02 原源码 API 再加载候选 API，均404与 `{code:NOT_FOUND,message:"This project action is unavailable.",retryable:false}`，两次画布不变、patch收据0。按既有 authorizeProject 契约修正预期，保留原失败证据。

## 机器守卫

[`value-identity-boundary.test.mjs`](../../../scripts/value-identity-boundary.test.mjs) 复用现有 import-boundary AST/路径求值器：所有 Server 源码及四个已解耦的画布模块禁止加载旧 repository/shared；新叶子禁止任何模块依赖与平台 IO，仅放行 Record、Object.keys、Array.isArray、JSON.stringify。检查14个消费者直接导入新 owner，两个旧 owner 无恢复定义或 re-export；有恢复体/转发/别名/规范化路径/动态 import/平台 IO 正负例。

另用 Item29 的实际已解析图检查 history 的整个运行时闭包，遇未知/外部边失败，不只检查入口的直接 import；注入 mapper→database 的间接负例必须命中。该检查不声称覆盖任意混淆代码、反射或包内数据流。新增两步 CI 覆盖行为/Local兼容/闭包与真实PG收据；现有其它门禁不变。

## 十二领域增量筛选

复用 inventory 01–03、17及既有 ADR，只补本次精确基线的入口、调用和裁决，不重画旧地图或将未调查标记为无价值。

|领域|本次实际源码核对与 owner/消费者|本批判断与保留范围|
|---|---|---|
|UI设计系统|main.tsx、design-system/tokens.css；Server入口与现有品牌token|不改 JSX/CSS/控件/框架，无视觉重做；键盘窄屏与Item43风险仍开放|
|业务领域|production-plans/service.ts、lineage.ts；命令收据、brief确认、发布来源消费者|JSON replacer 与 identity 不同，方案B拒绝；Review与Production仍分域|
|API契约|business-router Canvas PATCH、api/client.ts、api-response.ts|仅替换摘要算法来源；envelope、幂等兼容、404/409与授权不变|
|状态数据流|canvas-history、canvas-save-changes、两个controller；PG CanvasDraft与Local journal|采用A，去重复算法与存储依赖；不合并React历史、PG事实与Local日志|
|数据访问缓存|material-preview、project-material-upload；签名URL缓存与上传完成校验|已有owner，不重做PR99/100/109/115；签名TTL、跨tab等剩余范围保留|
|配置环境|server/config/env.ts、API client公开VITE_API_BASE_URL|无新增配置、凭据或依赖；全产物密钥审计仍非本批证明|
|错误重试|authorization/policy、agent recovery-policy、Local services/shared|404隐藏动作与strict JSON错误合同保留；不改变unknown重放或错误策略|
|日志可观测|api/request-route.ts、router请求日志、runner的usageByRequest|模板日志与Invocation事实不同；本批不制造logger或费用账本|
|权限身份|Identity Session、authorizeProject、Canvas PATCH write事务|同一会话/资源/请求基线对照和现有C4回归；不放宽viewer或跨账号|
|命名目录边界|Item29图、repository/shared及14个调用方|共享叶子有真实跨层消费者，删除五条旧helper直接边；非目录搬迁|
|公共基础设施|shared/export-file-builder、agent-tool-input与本批value-identity|前两项已完成不重做；本批只收敛逐字相同的identity，其他serializers保留|
|测试构建开发工具链|package.json、CI、Item29、Local/PG fixture|新增独立真值/变异/闭包/PG测试；不新增summary骨架或改变CI计费/required政策|

Item47已由PR116合并为2c3477f；Item51已由PR119合并为fc7bc02，不再列为待实施。Item43保留OPEN与暂停重复实验；没有重跑其浏览器实验。Local退休、强合Review/Production、强合lineage等既有否决继续有效。

## 验证、Notion、CI与回滚

本地 Node24.18.0 / macOS arm64 / 独立PostgreSQL16：行为、边界、instant history、Local基础设施与Canvas C3共29/29，新增PG收据1/1，既有PG repository/C4业务共4/4，均零skip。typecheck、lint（319个MJS）及 `tsc -b && vite build` 通过；有受控失败与修正记录，没有重复刷绿。没有全量npm test、Chrome交互、RustFS、Linux cgroup、生产、真实付费provider或PG17运行证据；CI配置使用PG17，不把本地PG16外推为PG17已验。

另有Item29隔离图fixture 1/1、零skip；最终依赖快照697节点/4685引用、diagnostics0、已解析runtime SCC0、`--check` exit0。引用数含新增测试，不是优化量；有限静态图不等同全程序依赖证明。修改文档的相对链接与diff检查通过。

Notion只读对照页 `415ac904-6c55-8112-a302-ec7d4092c985`（FORGE AI｜当前研发状态（唯一基准）），2026-11-30 02:39:44 UTC完成读取，page_last_edited_at为2026-11-29T16:30:40.959Z、verification=unverified。页首11月30条目仍记录main1416a401与Item51下一批，Git/PR119更晚；沿用其已完成项不重做、Item43暂停、真实消费者/删除/复审门禁，不用历史生产声明代替本批验收。未改Notion或连接生产。

PR119 merge run46286694194已核实checks与release-workflow-fast均runner_id=0、steps=[]，annotation明确账户付款失败或spending limit；docker为skipped。不是测试绿，也不是代码跑后失败；未rerun、改计费或保护。本批PR精确head、checks与独立复审结论在交付报告记录，不能提前宣称CI通过。

回滚整体revert本批commit，恢复旧body与全部imports/测试/CI/doc。没有数据库迁移、localStorage/IndexedDB格式变更、历史hash重算或数据回填；回滚不需要重放业务命令。原snapper package-lock.json dirty未动，本worktree锁文件无变更。

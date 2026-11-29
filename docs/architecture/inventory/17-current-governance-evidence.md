# 当前治理证据与剩余价值

2026-11-29，源码基准 main `627d456841d58c300a8d7f8f108ec62992cc7941`，本轮 fetch 与 GitHub PR 查询核实。职责 owner 指模块而非未经确认的个人。已核验只表示指定合同有证据，局部不代表整个领域完成，未证明不自动生成重构任务。未部署、合并或调用付费模型。

## 实际交付

[PR93](https://github.com/mushui-crypto/forge-ai/pull/93) 至 PR108 以及 PR110 已合并；PR109 当前 OPEN，图片读取失败预算不能列作已交付。93执行读取、94历史盘点、95 runner/语法、96导出、97工具输入、98资源HTTP、99分页、100上传、101Trace、102Canvas Output、103信号退出、104依赖门禁、105 PG preflight、106 CORS、107 UI文档、108日志路径安全、110 batch fixture CORS分别是局部交付。合并不是生产发布证据。各批 ADR 见本目录 04–16；历史 README 和 inventory 01–03 不可当最新统计。

## 十二领域

|领域|权威 owner 与实际消费者|机器合同/证据|判断及限制|
|---|---|---|---|
|UI设计系统|components/ui、tokens 与业务 CSS；ServerModeWorkspace/Canvas|modal-component-guard；Item34真实登录组件浏览器fixture|局部；品牌Button替换改变高度/字重/布局，不能按类名重复删除；全页面键盘窄屏未证明|
|业务领域|PG domain repositories；Workflow read-model、Production plans/results、Agent|workflow-execution-read-model.test；E04/batch合同|局部；通用Review写API unavailable，Production批准与Agent计划评审不同|
|API契约|business-router及resource/trace/canvas-output handler；apiClient|inventory08/11/12边界与行为fixture|局部；中央事务/授权不属于子handler，未证明全路由schema统一|
|状态数据流|state.ts、CanvasOutputRepository、OutputCardRepository；scheduler、OutputCards、Canvas|Item31最终132 pass/0 skip（历史隔离PG证据）|局部；Execution、Job lease、slot、人工采用和Card draft是不同事实；不合并owner|
|数据访问缓存|PG/S3事实、material-preview与upload-controller投影；缩略图与上传UI|item23/24；Item35坏对象6次错误6次签名复现|局部；PR109未交付，签名TTL bearer边界保留；跨tab恢复未证明|
|配置环境|server config/env、composition root；HTTP/storage/runtime|storage CORS owner合同及PR106/110|局部；公开变量白名单/全产物密钥门禁未证明，不凭未知新增抽象|
|错误重试|各domain error与provider outcome；API catch、worker、上传恢复|取消/unknown合同；PR109候选|局部；unknown不能自动replay，浏览器transport与server adapter语义不同|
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

本轮 `node scripts/item29-dependency-snapshot.mjs /tmp/item39-dependencies.json --check` exit0：675节点、4540引用，2791 internal、1290 builtin、391 external、54 asset、9 computed、1 unresolved-local、3 unresolved-bare、1 outside-inventory；diagnostics0，已解析runtime SCC0、type SCC2、combined SCC3、跨层157。数量是引用而非独立调用方。

方向为 UI→API/窄Port→HTTP→授权/领域服务→PG/runtime/storage/provider；双端可依赖纯shared合同；Local/IndexedDB仍限兼容回归。禁止UI直接server/pg/S3与server直接Local service/database值边由现有门禁约束。未解析包括容器/app/node_modules/pg、模板cc/phaser、JSON schema、computed表达式；脚本执行字符串、自定义wrapper、eval、第三方loader与传递包数据流不完整。详细分类/历史修正见[item29](item29/README.md)，以其顶部修正覆盖旧段落。无运行时环仅限已解析图。

## 任务池裁决与下一批

关闭候选而非关闭领域：Item31取消统一helper因现代路径已同owner、legacy/API错误与startedAt合同不同而关闭；Item34仅Button类名替换无安全删除收益关闭；Item36选定PG preflight已直接失败，新增summary工具关闭；Item37通用Review/Production合并与selection/review再次提取关闭（后者已委托同owner且有真实兼容消费者）。Item38新增Membership审计政策仅未来决策，不制造当前阻塞。Local保留期限、通用Review开放、多角色会签、部署拆分同样仅未来选择。

精确下一批只有一项：跟进[PR109](https://github.com/mushui-crypto/forge-ai/pull/109)既有图片恢复预算切口，由material-preview owner承接真实img消费者，删掉无条件onError重签旁路；验证持续坏对象只自动重签一次、手动重试、成功清预算、project/material/variant/version隔离、TTL及pending不受损，并持有浏览器请求计数与CI。它仍未交付，不另造竞争实现。除此没有由当前证据支持且有真实删除收益的安全实施候选；未知覆盖保留为限制，不设无限重构清单。历史P0/P1整项维持局部/未证明，不能因上述候选关闭宣称全领域完成。

## 证据来源与验证范围

核读 /tmp/item28-audit.md、item31-state-owner-audit.md、item31-cancellation-baseline.md、item34-ui-browser-baseline.md、item35-resource-cache-audit.md、item36-test-responsibility-manifest.md、item37-review-production-owners.md、item38-auth-boundary-map.md最终追加段；临时报告不是长期仓库依赖。本页保存其关键裁决：Item31最终132/132；Item37原缺URL失败及后续隔离Linux E04/batch 3/3、无skip（PR110固化fixture）；Item34仅真实组件+API fixture，不是生产登录；Item36负向不是PG正向重测。历史D1/Linux与生产记录各自按原环境/跳过限制，不升级为本轮通过。

本轮仅文档与依赖快照，具体文档检查和PR CI结果见交付报告；未重跑数据库、浏览器、媒体或全套Linux。原package-lock.json修改保留且不入提交。

# Workflow 创建限流：把等待时间交给 HTTP 调用方

基线 main 13d1d2b；这是独立于登录会话字段和 Workflow 入库锁的批次。B03 实施合同（phase-09/b03-implementation.md）承诺 429 带 Retry-After。WorkflowExecutionApi.checkStartLimit 按 actor/project 和窗口计算剩余秒数，WorkflowExecutionApiError → business-router.pgError → 安全文案映射均保留该值。旧 router 只将错误写为 JSON，HTTP 客户端收不到等待时间；身份登录限流则单独写头部。旧 B03 只直接调用业务 handler，无法发现 HTTP 头丢失。

方案一在 Workflow 创建响应单独添加头部，需让外层识别特定路由或在每条错误返回分支复制“头部+envelope”。方案二让现有 HTTP 路由统一写有类型的业务/身份错误：只在错误已提供等待秒数时写头，原错误仍决定状态、文案和 retryable；登录警告保留在原位置。采用方案二，去掉身份分支的独立写头和三处业务错误序列化，HTTP 外不重算窗口，不添加自动重试。删除该出口会重新分散同一传输合同，恢复旧实现即可重现缺头。静态文件错误、未知认证异常和文件响应有独立协议，未搬入此函数。不动持久数据、部署方式或限流计数。

隔离 PG16.14（54347、46 条迁移至 051），Node 24.18。旧 B03 43/43；把仅观察业务对象的限流用例移到真实 Node HTTP 监听端口后，原实现 41 通过、2 失败（父项和子项）、0 跳过：HTTP 已返回 retryable 429 并未写第二条 Job，唯一失败在 Retry-After 缺失。候选 C1+B03 44/44、0 跳过：首个请求 202 无该头，第二个 429 有整秒数，值与限流器配置的 31 秒窗口及实际耗时相符；登录限流仍按既有契约。命令：DATABASE_URL_TEST 指向自有实例，运行 node --experimental-strip-types --test --test-concurrency=1 scripts/p085-c1-identity.test.mjs scripts/p09-b03-execution-api.test.mjs。typecheck、lint、build 通过。不是多实例限流或生产流量验收。

## 剩余范围核对

以下引用的既有批次与本批重跑分开；冻结提交不代表都已合入 main。

|范围|真实读写者、已有证据|保留与删除的判断、开放边界|
|---|---|---|
|UI 与规范|MembershipWorkspace 以独立表单及 embedded 模式服务 ServerModeWorkspace；Item34 登录组件浏览器基线和库存 17|不以替换原生 Input/Button 的数量衡量收益；现有按角色的可见控件、焦点和窄屏需真实交互对照。认证 Input 全页未核验；不改已验收视觉。|
|领域|ProductionBatchCoordinator → Director.submit 的 actor 会话只需三字段（bcc08b3）；实际批准工作与通用 Review 是不同写协议（Item37）|三字段缩窄已独立交付；统一批准写入口会把状态机分支转移给调用方。剩余跨域直接写与开放通用 Review 不在本批。|
|API|除本次 429，dd6b910 保留 /auth/me 完整返回，C1–C4 六项通过。MembershipWorkspace 自带 fetch 与 createApiClient 均调用 /auth 或 /projects|不能直接改用后者：其 baseUrl 可配置、超时 15s、CSRF 读 cookie，并且合并写请求；前者相对 URL、状态中的 CSRF。迁移前需决定并验证这些行为，不能只删一行 wrapper。|
|状态|runner 产生 preview，ConversationRepository.detail 投影；72c45fe 的 mixed-version 与独立 PG 基线，3a5782e 补反向旧标记歧义|保留 preview 与最终消息：短长片段、失败 prefix、完成隐藏及旧 runId 有不同需求。跨域恢复及所有历史读者未穷尽。|
|缓存|openMaterial、previewLinkedFile → getMaterialDisplayUrl；24abf4a 防止会话切换时迟到的签名 URL 交给调用方|已审 PR134 保留范围；删 owner 会将取消及 fallback 归属分给页面。两个真实标签的通知传播、TTL 仍未验。|
|配置|Runner 逐任务读取 knowledgeAccessAllowed；df2a715 同 runner 撤权；3a5782e 对知识桥进程读取作定向验证|全部改启动快照会丢运行期撤权；保留不同读取时机。其余 flags 未形成完整生命周期矩阵。|
|错误重试|B03 checkStartLimit 与 HTTP 错误出口；Scheduler 对外部结果未知时保留 outcome_unknown|本批修外部等待头；不能因 retryable 就为已外发的任务自动重新派发。多实例共享窗口须另行决定。|
|日志|createForgeServer 的六条 worker 错误回调已由 dca02a3 统一 stderr；本轮 worker-error-contract 8/8 无跳过|保留不同事件类别；将 HTTP requestId、审计事件或 usage 并入固定两字段输出会丢合同。Worker/迁移/storage 关联与 retention 仍未全面验证。|
|权限|680fd9c 将 findExisting/createJob 的事务内准入及旧键读取收敛到同一函数；旧 B02 39/39、B02–04 131/131，两项变异失败|不删除第二次事务复核。取消、项目成员与私有画布权限各有不同事实；没有全面的并发顺序证明。|
|模块边界|Item29 门禁由生产入口守卫 ef376f8 等支持；本批 --check 709 节点/4747 引用、0 diagnostics、已解析运行时环 0|不为去除类型环大搬目录；8 computed 和未解析/图外引用仍在，直接边不是整程序证明。|
|基础设施|storage provider 为签名与字节 owner，PG 为任务事实；29/30 的 API/事务消费者及已审历史读者|把两者合一会混淆对象存储失败与事务提交，拆服务也没有部署收益基线。无数据迁移或拓扑改造。|
|工具链与技术栈|W02 chooseFiles([]) 两次在 CI 的 256 行未收到原生 chooser（PR133、134）；原 main 与 PR133 本地 W02 4/4，PR134 本地隔离 PG/RustFS/Chrome 同样 4/4。此前另有 mobile preview 超时|同断言不证明同根因；PR134 保留绿的 pull_request 与失败 push，不放宽交互或手动重跑。本机未稳定复现，保留取证候选。未测全 Linux、未做 bundle/依赖实时审计，不改框架与 required checks。|

本轮选能在旧实现产生确定性失败、且可用已有公开合同裁决的 HTTP 缺口。以上未决项不是全库完成：需要不同运行环境、真实双页或产品决策的范围保留。后续优先独立复审本提交和 680fd9c；本阶段不在同一变更夹带其他接口或 Chrome 修复。

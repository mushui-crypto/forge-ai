# ADR-032：三条 API 分支共用请求体对象解析规则

基线 `13d1d2bdaa0ee32c9dacf27a57217866aa9e8354`。auth/login 将 email/password 传给 IdentityService.login；POST projects 将 name 传给 MembershipService.createProject；POST projects/:id/tasks 将 intent/assetVersionIds 传给 agentRuntime.createTask。调用方需要字段和各自的授权顺序，同一 HTTP 编码规则不属于这三个领域。

保留三个 parser 会使媒体类型、空白、JSON 对象判定和公开错误在三个地方修改。改为一次全局解析会改变未命中路由、存储未配置、health 等入口的优先级。选择路由器内私有纯解析函数，仅在原有三处 body-parse 之后调用，保留有界读取、日志归属和下游对象；不扩大 JSON 类型、改变 Content-Type 前缀匹配，或迁移数据。删除检验：三处旧解析块全部删除，各消费者不新增判断；若删去共享对象判定，数组会到达登录服务，实测 409 而非 400。

验证：在旧与新 router 上分别执行 `node --experimental-strip-types --test scripts/request-route-metadata.test.mjs`，均为 7 pass / 0 fail / 0 skip。新增一项发出 21 次真实 HTTP 请求，覆盖三路的 415/400、错误消息/码、requestId、日志、空白及带参数的大小写媒体类型；登录替身验证空字段和有效字段的实参。该项对另两路只断言通过解析进入下一阶段，未验证业务写入。只运行新增项并去除对象形状检查：0 pass / 1 fail；还原后 7/7。typecheck、lint、build 通过。没有数据库迁移、PG 写入验证或新增依赖。

任务池：本批只冻结输入合同以待独立复审。跨域状态恢复、两个真实标签缓存通知、配置读取时机、日志跨进程关联、授权并发及依赖图的动态引用仍开放；此前分支 2b084cd 的 inventory/31 记录各领域保留和暂缓依据。MembershipWorkspace 客户端的 base URL、CSRF 来源和写请求合并策略不同，不能只删包装；涉及产品政策或拓扑的候选另议。

# ADR-034：JSON 读取中断与写入收据分开处理

基线 main 13d1d2b。readCanvasOutputExecution → apiClient.get；useCanvasOutputExecution 抑制已主动取消的结果，真实超时则由 canvasOutputProblem 将 REQUEST_TIMEOUT 映射为「请求超时，请重试」。旧客户端在收到响应头前能区分取消、超时；收到头后 response.json 中断时一律报告 INVALID_RESPONSE。针对写入，useServerCanvasController.patchWithRetry 会对 retryable 错误再次发送，而一个已返回 200 的写入可能已经提交，不能把缺失的写入收据普遍标为可自动重试。

方案一：在各读取者解释 INVALID_RESPONSE。该错误也代表真正的畸形 JSON，调用者既拿不到客户端计时器，也不能推断原因。方案二：在客户端按阶段识别同一个取消/超时事实。采用后者，对 GET 在获取响应和消耗响应体时复用原来的中断分类，替换「所有 GET body 错误都是无效响应」的旧分支。畸形 JSON 保留 requestId、status 与非 retryable；POST 等写入得到头后仍走原收据恢复路径。删除分类后返回基线错误，把分类扩大到写入则会改变重试决策。没有移除幂等键或增加自动重试。

实测：HTTP 测试在回环服务器发出 200 和首块 JSON 后才触发 deadline/主动取消，以原生 fetch 读取响应。旧 P085-A 套件（含新回归）8 pass / 3 fail / 0 skip，其中两个叶子失败、一个父项失败；畸形 JSON、写入收据负例通过。候选运行 `node --experimental-strip-types --test scripts/{p085-a-api,p085-c4-client}.test.mjs`：14 pass / 0 fail / 0 skip。去掉 GET 限制，定向变异 3 pass / 2 fail（写入叶子及父项），还原。typecheck、lint、build 均通过。替换计时器以准确选中响应体阶段，不代表真实慢网、浏览器或全量并发；未改变 HTTP 接口、文件下载或页面布局。

本阶段剩余高价值范围的停止依据：
- 跨标签身份变化：24abf4a 的验证起点是 owner 收到身份通知。另一标签修改共享 cookie 但本标签尚未刷新时的策略（何时撤掉已显示预览、已签名 URL 的有效期）未决；不得仅凭当前缓存结构改变会话或 TTL 政策。
- 统一客户端：MembershipWorkspace 使用相对 URL、会话响应提供的 CSRF、直接写入；apiClient 使用配置的 base URL、cookie CSRF 和合并写请求。删除任一所有者都会改变实际协议；未迁移。
- 跨进程日志：HTTP 日志有 requestId，异步 postgres.pool.error 在连接池回调中只有 stage/code/retryable，后台工作可能没有 HTTP 发起者。统一强制 requestId 会制造关联或丢失类别，未发现可以安全删除的全链路层；保留追踪与留存政策待确认。
- 权限与基础设施：PR136 已验证创建与重放各自持锁后的准入，不代表所有并发或取消路径。对象存储字节不受 PG 事务回滚控制，不能把 storage 和事务重试当作同一合同。多实例限流需要共享存储或运行时政策。
- 工具链/模块：PR135 四次实际弹窗流程均恢复到原触发按钮，远端只有联合断言失败；无稳定根因，不改组件或放宽断言。直接模块图不能裁决计算型引用或全部传递依赖；依赖升级、大搬文件无收益基线。
- 领域/状态/配置：inventory/31 已列出 run preview 与最终历史消息、运行期知识撤权和启动配置各自读者。未发现可将这些事实合并而保留旧历史/撤权的证据。生产数据、双真实标签、全部 UI、依赖技术栈和 Linux 完整验收尚未全面调查，不声称全库收口。

本批冻结后，将优先跟进已交付 PR 和独立复审。以上未决项若有真实反例、明确政策或环境证据，则重开相应候选。

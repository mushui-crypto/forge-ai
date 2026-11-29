# Item35：图片读取恢复 owner

2026-11-29，基线 ac7bcdb；本地实施，发布与合并未授权。

## 事实与决定

独占 Vite HTTP fixture 实际挂载 MaterialThumbnail；签名 API 返回 ready，图片 GET 持续 403。原实现约 1.2 秒发出 74 次签名请求、73 次对象请求，确认 onError→retry→invalidate 的循环可达，而非仅 VM 推断。

material-preview.ts 继续拥有签名 URL、pending 去重、账户 scope、variant 和处理器版本合同。新增的窄图片失败预算也归此 owner：第一次对象读取失败允许一次强制重签，再次失败停止自动请求并显示手动重试。预算按签名缓存键和服务端 resourceVersion 区分，成功加载清除，手动重试重置；scope 切换清除并通知已挂载 hook。对同一响应的并发错误只复用一次刷新。比较响应实例而非 URL 字符串，因为同秒重签可得到完全相同 URL。

三个相同语义消费者 MaterialThumbnail、CanvasResourceLibrary/ResourceThumbnail、CreationHome/AssetCover 使用 reportImageError/reportImageLoad；删除直接 onError=retry 和 AssetCover 的 failedUrls 平行账本。静态失败提供原生重试按钮，阻止冒泡触发卡片操作；卡片主体改为容器与独立名称按钮，避免嵌套按钮，保留点击与拖拽。未找到环境可用 impeccable skill，按现有 Industrial Creative 层级和原生键盘控件审视，不重做布局。

## 保留的不同合同

DirectorDeliveryImage 和 WorkflowInputFields/WorkflowDefinitionEditor 原有的失败占位、显式重试/原图 fallback 并非无条件自动重签，保持其语义；普通画布素材读取也不迁移成自动重签。上传剩余有效期 PUT、下载 attachment、原图及 derivative 不合并。API 401/403 不自动重放；derivative pending 轮询、非图片 failed/unsupported 缓存、正常签名 TTL 提前刷新不改变。终态图片失败的 TTL 定时器停止自动刷新，用户显式操作可恢复。

## 验证与限制

scripts/item35-image-recovery-browser.test.mjs 使用实际 Chrome、实际 React 组件/hook 与独占 HTTP 图片 fixture；覆盖坏对象只签两次、手动恢复、成功后的新失败、同素材并发、相同 URL、项目/素材/variant/resourceVersion/scope 切换、pending 与正常 TTL，以及 API 403 无自动重放。CI 接入现有 UI contract 步骤。

该 fixture 不连接 PostgreSQL 或 RustFS，不声称验证数据库授权事务、真实存储签名到期或生产故障频率；HTTP 403 是受控对象 fixture。没有付费模型、schema、保留策略或存储配置变更。测试 finally 关闭独占服务器、Chrome 和临时 profile；未创建数据库/bucket/容器。原工作区 lockfile 修改保留；隔离工作区未修改 lockfile。

回滚为整体 revert 本批，无持久化迁移。独立任务池：画布资源 DTO 缓存的账户 scope 与普通画布长期 URL 恢复仍需专门真实页面证据，不由此批扩大。

## 独立复审修订

首次实现漏查了 MaterialThumbnail 的父级交互：AgentComposer 参考图选择 Button 与 ProductionBoard 任务主 Button 中都可能出现嵌套重试 button，原先两类卡片测试通过不足以排除这一 P1。修订后 renderAction 只把非交互缩略图交给原主按钮，重试由 MaterialThumbnail 渲染为主按钮的兄弟控件，不以 stopPropagation 掩盖非法 DOM。任务主按钮的 data-task、阶段点击排除按钮、参考图选择/弹层关闭与焦点返回逻辑继续保留。

全部消费者复核：ServerModeWorkspace 的 article 素材行、PlanTaskAgent 的成果 div、AgentComposer 当前参考图 div 允许独立重试；AgentComposer 选择器和 ProductionBoard 卡片使用兄弟控件接线。Composer 只读/提交/上传锁定同时禁用选择与重试。手动重试控件在恢复后保留，加载期间 disabled/aria-busy，恢复焦点时不抢占用户已移往其他控件的焦点。

scripts/item35-thumbnail-consumers-browser.test.mjs 挂载真实 AgentComposer、ProductionBoard 与 GlobalAssetLibrary，加载 main 的全局 token/button/home/glass CSS，以及 server-mode/canvas/production CSS，以独占 HTTP 坏对象验证终态与实际签名计数。覆盖指针、Enter、Space、任务/参考图动作不误触、锁定、延迟签名加载态、焦点恢复、1280/390px 几何及截图；原并发/scope/TTL 回归继续运行。截图写入 /tmp/item35-consumers-evidence。资产名称按钮补透明无边框与 focus-visible 样式，首页名称按压反馈恢复。真实 CSS 下给弹层 28px、任务 40px 图片槽固定尺寸，避免图片替换图标后零尺寸；图片签名仍以 IntersectionObserver 可见性门控，去除其后的第二重 img lazy 门控。

这些是组件级真实 DOM/CSS/Chrome 与受控 HTTP 证据，不是完整 Workspace、所有辅助技术、PG/RustFS 到期签名或生产验证；未更改失败预算、上传保留策略、模型调用或 lockfile。

## Fixture 启动独立性

后续有界诊断在consumer交互前观察到内部`.vite/deps/react.js` HTTP504。旧两个fixture的自定义plugin名字不同，Vite配置hash因此不同，却写同一默认optimizer缓存。受控回归确认第一服务React请求200、ReactDOM优化文件已存在且登记；第二个真实Vite optimizer清除共享旧缓存并暂停优化后，确认文件消失，第一服务对尚未转换缓存的ReactDOM请求返回504 `Outdated Optimize Dep`。这证明fixture启动路径可被另一个optimizer破坏，不证明较早的board pointer签名超时与此同因。

两fixture现只通过scripts/lib/item35-browser-fixture.mjs拥有独立临时cacheRoot，使用普通bare React/ReactDOM导入的版本化模块入口，并在浏览器导航前transform静态真实消费者图及waitForRequestsIdle。close或启动失败均删除自己cacheRoot。不是产品缓存层、不改产品Vite配置或依赖。新startup回归分别验证旧受控失败路径、新独占缓存和已就绪版本化依赖，并接现有CI测试步骤。

原pointer/helper、严格签名计数、交互超时与所有断言保留；只有失败时附加DOM/hit/disabled/focus、HTTP请求计数及截图后重新抛出原错误。一次完整原七文件组合通过不能关闭原pointer稳定性风险，也不替代远程required checks。临时Linux Node22/Chrome wrapper差异与先前诊断限制仍有效。

失败关闭需先等待Vite扫描结束再关闭optimizer：Vite6.4.5并行关闭扫描与当时已有优化结果，扫描稍后登记的结果可能在root删除后继续写入。helper现等待scanProcessing及optimizer.close完成，然后关闭server，finally删除root，并传播关闭错误。受控扫描屏障回归验证扫描未完成时不提前关闭，完成关闭后及后续I/O回合缓存仍不存在；另验证关闭错误不被吞。没有用固定sleep窗口猜测停止时间。

签名诊断改用真正的GET Network.requestWillBeSent集合；旧Chrome helper的requests只收POST，不能充当签名GET证据。Mac Node24/Chrome158新增一次完整八文件验证为35/36：具体卡在第一个Composer Space的keyUp CDP响应，keyDown已ack；10秒CDP超时和15秒held HTTP观察超时时，服务端held=0、composer签名仍2。原生keyup/click约在发keyUp后7.19秒记录；错误路径释放hold后，约18.05秒才记录到第三次GET并计数3，不能认定点击永久丢失，也不能定为已有held响应的等待闭环。后续延迟根因未证。诊断逐阶段记录并在错误路径释放held fixture且保留早期CDP rejection；未增加超时、重试/跳过断言或修改产品事件。本修订不关闭键盘或旧pointer风险。


## Fixture native keyboard contract

CDP Windows VK and native hardware codes are distinct. Chrome 158.0.8127.89 input_handler.cc copies nativeVirtualKeyCode unchanged; native_input_event_builder_mac.mm passes it directly to NSEvent keyCode. macOS HIToolbox Events.h defines Return=0x24 and Space=0x31, whereas old 13/32 identify W/U. The narrow fixture-keyboard owner now builds Enter/Space for the shared Chrome activate helper and Item35 consumer; Windows keeps its VK and Linux omits the optional native field rather than inventing a hardware code. Native pointer, DOM key/code, Windows VK, text, timeouts and assertions remain unchanged.

Sources: https://chromium.googlesource.com/chromium/src/+/158.0.8127.89/content/browser/devtools/protocol/input_handler.cc ; https://chromium.googlesource.com/chromium/src/+/158.0.8127.89/content/browser/devtools/protocol/native_input_event_builder_mac.mm ; https://chromedevtools.github.io/devtools-protocol/tot/Input/#method-dispatchKeyEvent . SDK source is Carbon.framework/HIToolbox.framework/Headers/Events.h.

One instrumented old/new comparison both passed; both old and correct Mac parameters recorded visibility hidden, so the comparison does not attribute hiding to the code mismatch. This confirms the field-contract defect, not the unique cause of every historical timeout. Consumer stability and original board pointer remain open pending independent review; no claim of production or hosted CI acceptance.

## Real storage lifecycle integration

`scripts/item35-real-storage-lifecycle.integration.mjs` reuses the existing isolated Vite runtime, Chrome helper, PostgreSQL migrations, real API upload flow and derivative runner. It requires local PG/RustFS explicitly, creates a unique database/bucket and synthetic accounts, and never intercepts signing or object responses. CI runs it in the existing sequential Resource HTTP/storage step. The test mounts MaterialThumbnail, deletes the actual thumbnail object while preserving its ready metadata, requires exactly one automatic re-sign followed by terminal failure, restores the same bytes/key, and uses real pointer manual retry. A second object-loss cycle checks that successful onLoad clears the budget.

The fixture disables Chrome HTTP cache and waits for the next real SigV4 signing second between deliberate object-state changes: same-second URLs can be identical and an already decoded image can survive HTTP-cache disablement. It does not fabricate URL parameters or replace product image events. Actual object status comes from CDP Network.responseReceivedExtraInfo because blocked opaque 404 images may omit responseReceived; server request completion independently records signing counts. Terminal idle observation is bounded, not proof for arbitrarily long failures.

Authorization checks retain the actual contracts: anonymous API 401, foreign account/project-material mismatch 404 without a URL, and a mounted scope change clears the prior thumbnail and makes one denied API read without object requests. The scope setter is invoked as the workspace composition root does; this is not full login/logout UI acceptance. Previously issued S3 links remain bearer capabilities until expiry, independently of browser cache scope. With the unmodified default 180-second TTL, the mounted image refreshes around the existing 15-second margin, the old signature naturally expires at real storage, and the refreshed URL remains readable. It does not test every TTL configuration, production provider, browser/OS or long-term stability; the historical Mac keyup and board pointer failures remain OPEN. Cleanup deletes only the unique bucket/database and closes owned browser/server resources.

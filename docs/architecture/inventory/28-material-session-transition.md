# 素材预览切换会话时的未完成请求

基于远端 main 13d1d2b。ServerModeWorkspace.openMaterial 与 previewLinkedFile 都调用 getMaterialDisplayUrl；展示链接在派生图不可用时尝试原图。useMaterialResource 复用 getMaterialResource，并以调用者自己的 AbortSignal 停止观察。身份变化通过组件 user.id 和 authEpoch 通知 setMaterialPreviewAccessScope。

原实现清空 links 和 pending，晚到的请求不会重新写入缓存，但仍将旧的签名链接返回给原调用方。openMaterial 收到返回值就写入预览状态，visiblePreview 仅检查当前素材列表包含该 materialId。linked preview 有自己的 actorScope 检查，但收到链接后可能先读取文本。两个消费者的要求都是从发起请求的会话获得链接。SSR 测试通过受控 API 延迟证明清空缓存后旧调用仍成功返回；这是数据访问合同的复现，未使用真实账号复现浏览器间访问。

比较两种方案。为每个页面添加独立结束标记要让多个调用者自行识别 scope 变化，也不能避免旧调用在新会话请求原图。采用缓存 owner 按会话拥有一个 AbortController：切换时中止在途 GET，同一 scope 的订阅者仍各自决定是否停止等待。即使 transport 延迟返回，拒绝已结束会话的结果；展示函数在异步恢复后检查同一信号，覆盖缓存命中与两阶段读取之间的切换。回到原账号也不会重用已中止的信号。素材列表忽略由此产生的 AbortError。删除 owner 层检查将迫使调用方重复管理 GET 和 fallback 之间的归属，原代码的确定性失败已证明这一点。

基线原展示合同 1/1。新增“延迟后切换再切回”断言在未改产品代码时失败（旧调用返回成功）。修复后该测试 1/1，包含 ready 与 pending 的在途响应、中止信号、重新获取、缓存命中后切换及无跨会话原图回退。独立 Chrome 的 MaterialThumbnail 图片恢复用例通过。三个文件合跑 2 pass/1 fail/0 skip：真实样式的缩略图消费者 Space keyUp 超时，随后等不到 held signing HTTP request。基于未修改的 13d1d2b 另跑该文件 0 pass/1 fail/0 skip，同样出现 keyUp 超时，最终错误为 Runtime.evaluate 超时。两者终点不同，不能据此宣称相同根因或关闭 Item43。typecheck、lint、生产构建通过。

本批只处理实测的会话通知与结果交付竞态。另一个标签页的 cookie 改变如何通知本页、已签发链接的服务端 TTL、项目切换与 UI 已展示内容不属于本批覆盖；尚未测两个真实浏览器标签页，不增加全局身份广播协议。服务端或产品对即时登出传播的需求及真实双页基线应另行调查。冻结后交独立复审。

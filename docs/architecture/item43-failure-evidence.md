# Item43 浏览器失败附件

此能力用于定位下一次失败边界，不是历史 Mac 交互根因修复。旧 native launch 超时、Space 延迟与 board pointer 失败保持有效且未证明同因。

`item35-thumbnail-consumers-browser.test.mjs` 使用 `withBrowserFailureEvidence` 与现有 `openChrome({evidence})`。仅该消费者启用；其他 shared harness 调用不安装观测脚本。每个测试独立保存最多256条记录，只有异常或 node:test abort 才写 JSON，目录为 `FORGE_W01_EVIDENCE_DIR`，默认系统临时目录 `forge-browser-failures`。失败附件写入失败不覆盖原错误，不自动重试、不修改超时或严格请求次数。

记录包含 Node 收到时间、页面 performance.now、visibility/focus、事件可信度、捕获阶段 defaultPrevented、控件 tag/retry/disabled、rect/中心 hit、pointer 坐标、CDP Input 发送/响应/超时、签名/对象网络请求响应类别与状态、服务端签名计数。附件不保存 CDP payload、URL/query、选择器、HTML/文字、输入值、cookie/token、HTTP正文或原始错误消息。字符串仅允许固定枚举与标签名；文件权限0600。原fixture已有日志/截图不受此新增JSON schema保证。

`materialEvidencePlugin` 仅在测试 Vite load hook 中，对两个精确文件插入真实 thumbnail onClick 入口/出口和资源effect入口 marker；正常生产源文件没有改动。插入点不匹配就报错，不能悄悄宣称marker有效。handler marker证明真实函数被进入/离开，不证明每个内部步骤成功；effect marker证明进入effect，不证明网络已到服务器。HTTP计数与网络事件需共同判断。consumer只标记board/other，不输出素材ID。

这些事件通过CDP Runtime binding送到Node环形记录，失败时不依赖新的Runtime.evaluate来抢救日志。页面被卡住时未送达的binding仍可能丢失；记录是收到时间而非跨进程精确同步。捕获阶段prevented=false不能证明后续冒泡阶段没有阻断，有限环也可能淘汰早期事件。几何读取与binding增加少量观测开销，不能从单次时长推导故障概率。

验证入口：`node --test scripts/browser-failure-evidence.test.mjs` 检查容量、脱敏、成功不写出、失败保留错误身份与受控子进程断言退出1；`node --test scripts/item35-thumbnail-consumers-browser.test.mjs` 保留真实CSS/native键鼠与原断言。受控负例的子进程记录是人工构造的point，不声称它证明真实handler；真实consumer失败附件中的handler/effect标记才构成该链证据。原生调试器能力不是pointer事件链取证的前置。

CI仅在失败时上传上述目录中interaction-*.json，保留7天；不上传原日志、截图或整个证据目录。该上传路径尚需实际可运行Actions验收，付款未启动时不视作通过。

后续补充：每个页面事件携带 `performance.timeOrigin` 作为document epoch，记录document-start导航类型、主frame commit、显式navigate/reload、pageshow/pagehide。独立计数summary不受环淘汰影响，正常结束只打印这个计数摘要；失败JSON同时保留摘要。导航数据不包含URL、frame/loader原始ID。epoch是时间身份标记，不能证明没有同document HMR更新；验收应使用冻结归档并停止文件编辑。

图片恢复等待将原表达式的同一个 `image?.naturalWidth===1` 返回值透传，不增加成功条件或等待时间；仅在布尔状态变化时记录image存在/complete/widthOne/heightPositive、重试控件存在/busy/disabled/focused。load/error capture额外记录这些无URL图片边界；consumer固定区分composer/board/cover。HTTP200不等同图片load或谓词成功。`browser-document-evidence.test.mjs` 使用自有HTTP页面验证一次受控reload确实得到新epoch及reload类型。

旧70条Space超时附件存在busy与release之间的Vite helper reload混杂，因此仅作为诊断写出案例，不再作为干净产品故障因果样本；原始失败与日志继续保留，不因撤回解释而删除。

D2补充：记录默认execution context的创建/销毁/清空，binding每条自带context编号与document epoch，不把新context的事件并入旧document。测试runtime注册Vite beforeFullReload/beforeUpdate监听，仅写固定事件名；受控验证通过Vite协议触发一次真实reload，不编辑源码。summary含有限stage计数与Vite计数，便于成功样本证明观测点实际命中。

仅测试构建在真实state setter返回后记录enqueue，在MaterialThumbnail的useLayoutEffect记录commit及retried/loading/urlPresent/imageFailed布尔值；该commit表示此组件已经进入React布局提交阶段，不代表浏览器已经绘制、图片解码成功或整个应用完成。resource effect另记录attempt。原图谓词仍只检查naturalWidth===1，其余布尔量均不参与成功判断。

时间字段：time是Node接收时Date.now，nodeMono是Node performance.now；Renderer sourceEpoch=documentEpoch+mono；CDP网络保留cdpMono，并由request.wallTime/timestamp锚点换算sourceEpoch。导航完成后一次clock-sync保留Node请求前后区间与Renderer epoch，精度只限该往返区间（Date.now有毫秒量化）。不同进程的接收顺序不能冒充执行顺序；网络锚点与异步binding仍有调度延迟，不据毫秒邻近断言因果。无持续校时/高频额外轮询，图片状态沿原等待轮询且只在布尔变化时发出。

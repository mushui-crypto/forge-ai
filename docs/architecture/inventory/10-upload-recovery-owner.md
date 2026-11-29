# Item24：Workspace 上传恢复 owner

日期：2026-11-29。基线 `582984f4fe663743c457443a7188c9b9ef4bd038`（PR99）；本批只治理项目素材上传的浏览器操作生命周期。

## 现查与选择

ServerModeWorkspace 的上传/继续上传按钮、选中文件取消按钮、未完成列表取消按钮和“检查并完成”是真实消费者。前两类共享 activeUpload，独立取消只依赖异步 React busy，“检查并完成”直接 POST 后 loadTab，既无同步互斥也无 requestEpoch 过滤。因此同次渲染可重复恢复或交错删除，旧路由失败还会写入新路由错误。

useServerCanvasController 的 importImage 使用 uploadProjectMaterial，saveAsset 则持有文本上传 attempt、素材引用和资产幂等键；它们与 Workspace 的 XHR 进度、文件重选、cancel/delete 恢复合同不同。此批不合并这几种 attempt，也不抽取 Canvas 保存队列或建立万能 context。Workflow runtime 当前已有 execution-read-model v1，直接依赖 repository 的图/绑定纯函数和类型；没有发现字面 services/workflow 导入，不能用历史任务建议断言它仍然直接加载 Local Workflow executor。完整动态导入边界审计及双 owner 裁决仍留任务池。最新 PR99 双 CI 及 main CI 日志未见 ENOTEMPTY，本批没有猜测性修改 Chrome 清理。

## 决定与冻结合同

采用无 React/API client import 的 createUploadController，以一个闭包 active 持有上传、取消、检查完成的同步互斥。Workspace 继续唯一持有文件、session ID、进度、phase 显示、busy、错误、列表和路由 epoch；调用时传入具体请求快照和窄副作用函数。控制器不持久化、不调用模型、不改服务端授权/事务/audit/存储合同。

保留原新建→XHR PUT→complete 顺序、原文件名/mediaType/size、签名头、2xx 判断、进度取整与中文错误；已有 ID 先 complete，失败后 retry ticket，再 PUT/complete。发送时可取消，finishing 不可取消；取消先 abort，再等待 ticket/PUT 退出后 DELETE，DELETE 失败保留 ID 供列表恢复。过期成功/错误不 reload、不改文件/ID/错误；拥有 active 的 finally 仍释放 phase，busy 仍仅当前 epoch 释放。路由变更不自动重放、不自动 DELETE、不放开旧 active；这是冻结行为，长时间不返回的 XHR 仍可能阻塞后续上传，超时/离开策略需要另批体验决策。

有意修复：独立取消也占有同一个 active；检查完成同步占有 finishing，写 busy/phase，拒绝重复及交错激活，成功/失败仅在当前 epoch 投影。检查完成仍不自动清除选中文件，错误消息和 fallback 不变；临时对象 cleanup 仍走原 mutate，仅针对 terminal session，未被扩大为通用操作协调器。

## 删除与体验收益

删除 Workspace 两份执行体、ActiveUpload 类型和 activeUpload ref，以及 JSX 中旁路 complete 的 promise 链。全部四类按钮均委托新 owner；没有旧 fallback 或 re-export。Industrial Creative 样式、shadcn Button、文件 accept、进度 aria-label、列表 aria-live、按钮文案与键盘原生交互保留。依 impeccable 的状态一致性基线，检查完成与取消期间文件选择/重复操作正确禁用，解决跨项目错误污染；开发者和 Agent 可在单个无 React 模块测试操作合同。

## 验证与限制

- `item24-upload-owner.test.mjs`：9 tests，0 fail/skip。基线 fixture 来自指定 head 原上传/取消正文的机械提取，只以 options 替换闭包依赖；hash 固定。四种正常路径分别跑新旧实现比较请求和投影序列；新增独立真值测试覆盖同 tick 双触发、ticket 未返回取消、stale ticket/complete/error、网络失败重试、独立 delete 失败/过期、selected session 保留、finishing 禁止取消，以及消费者接线/旧 owner 删除。
- `item24-upload-browser.test.mjs`：真实 Chrome 加载生产控制器，原生 File/XHR 向独占 HTTP fixture PUT，服务端核对完整字节和请求顺序，held completion 验证重复请求不发出、解锁和无未捕获异常。不是 Workspace 完整点击回放或真实 S3 测试。
- 连同 Item23 回归，共 16 tests 通过，0 fail/skip。现有 `resource-upload-selection-browser.test.mjs` 在本机 PostgreSQL 17、RustFS、真实 API 和 Chrome 下 2 tests 通过，0 fail/skip，覆盖上传/412 重放、预览、UI 采用方向和真实资产选版回滚；它验证未变存储链，不声称覆盖新增 owner 全部竞态。独占数据库/bucket 由 fixture 清理；配置仅在内存中读取，没有复制凭据或修改共享容器。
- typecheck、lint、production build 通过；最终精确 PR head 的 CI 另行记录。未跑全量 npm test、Linux cgroup/decoder 门禁、真实模型或全端到端窄屏/历史矩阵。没有新增视觉或布局改动。

回滚为整体 revert 本批代码、测试、CI 接线及文档，无 schema、依赖或存储迁移。原工作区 package-lock.json 改动保留且不提交；不自行合并、部署或推 main。

## CI 新证据与独立清理修复

PR100 首个 head `072f16a0adc578a6da28b2cd3b09c784805b0cf0` 的 run `46205426645` 在 PR-03 真实图片/Canvas 断言及指标输出后，唯一失败为 `ENOTEMPTY: directory not empty, rmdir /tmp/forge-pr03-chrome-jNYoUe/Default`。这是本轮才出现的新证据，不能用前述基线未见错误的结论抹去。该脚本已有 terminateChild/SIGTERM、超时 SIGKILL 和 exit 等待；不重复添加 shutdown owner。仅给此处 recursive rm 加 `maxRetries:5,retryDelay:100`，与现有 Chrome fixture 的有限清理策略一致，容忍退出后短暂目录竞态，持续失败仍让测试失败。未更改浏览器断言、缩短集成范围或通过吞错标绿；完整修复 head 的真实 PR-03 回放与 CI 以交付报告为准。

修复 head `c94bc18` 的 run `46205892054` 完整成功，另一 run `46205887939` attempt1 在既有 Modal 测试 `Level 3 closed and focus restored` 超时；本机使用独占空数据库复现同一超时。脚本此前点击 Finish 后直接 Escape，没有等待 React 提交 busy=false。补充可观察的 `aria-busy=false` 且关闭按钮启用前置条件后，本机完整 Modal 回放正常 exit0，保留原层数、焦点、busy、Escape、窄屏与项目删除断言，不改产品 Modal 或拉长 timeout。失败记录和同 head 重跑历史保留；最终提交的 CI 仍需单独核验。

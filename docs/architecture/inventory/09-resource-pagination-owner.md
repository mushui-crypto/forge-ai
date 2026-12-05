# Item23：资源分页执行 owner

日期：2026-11-29。基线 main `38fcb10df9fbe991366d869a061b3aa6c5c2120f`，PR98 已合入且最终 head 双 CI 成功。本批仅治理 ServerModeWorkspace 的资产与素材追加分页。

## 现查与决定

真实调用方是资产列表的两处“加载更多资产”和素材列表的三处“加载更多素材”按钮，分别调用 loadMoreAssets/loadMoreMaterials。首屏和上传完成仍调用 loadTab；requestEpoch 由既有路由、项目、会话刷新路径统一递增。Canvas、Workflow 输出分页和全局 library 有不同的选择/恢复合同，不纳入此批；不迁移其状态或建立万能 context。

旧两份执行逻辑都使用 React loading 值防重，并在 epoch 不匹配时跳过 finally。前者无法阻止同一次渲染内双触发，后者使失效请求遗留 loading=true，跨项目再次分页可能被锁死。决定使用无 React/API 依赖的 createResourcePagination，为每种资源提供一个同步 in-flight owner；workspace 仍唯一拥有列表、cursor、loading 投影、错误与 route epoch。

## 冻结合同与有意修复

保留 GET 路径、limit=50、encodeURIComponent(cursor)、服务器顺序和重复项、不去重、不写持久化；首屏旧 items/assets/materials 兼容不变。追加成功原样 append 并替换 cursor；当前错误保留原消息，旧 epoch 的成功/错误均忽略。每种资源同 epoch 同步互斥；新 epoch 可以立即请求，旧 finally 不得解锁新请求。失效且没有替代请求时释放 loading；首屏 reload 同时清除两个 loading 投影。失败解锁并允许重试，空 cursor 无请求。

现有项目切换、刷新和浏览器历史继续使用原 epoch/URL owner，无新增缓存或恢复数据。上传恢复与 Canvas、Local、授权、事务、audit、存储生命周期均不改。视觉、按钮文字、disabled、键盘及窄屏布局不变；此批体验收益是分页不再遗留禁用以及防止重复追加，遵循 impeccable 的状态一致性要求。

## Deletion Test 与回滚

两个旧 try/catch/finally 执行体及 React loading 充当互斥锁的逻辑删除，两个真实消费者均调用同一执行器；没有 re-export 或保留 fallback。测试同时执行共享逻辑与检查两个真实消费者接线、URL 和首屏 reset。回滚本 PR 即恢复原实现，无 schema、数据或依赖迁移。既有 package-lock 修改不属于本批。

## 验证范围

`node --experimental-strip-types --test scripts/item23-resource-pagination.test.mjs` 覆盖同渲染双激活、原序/重复项、项目切换/刷新失效、旧失败与新请求交错、失败重试、空 cursor、资源独立以及消费者接线；接入 CI 的 UI contract 步骤。此处 deferred 测试证明执行合同，不等于浏览器历史端到端、真实 PostgreSQL/RustFS 或 Linux cgroup 验收；后者不作为本批通过声明。

作者本地结果：6 合同通过、0 fail/0 skip；typecheck、lint（289 MJS 语法检查）、production build、diff-check 通过。未运行全量 npm test、真实存储/数据库、Linux 验收或新增浏览器回放；最终 PR CI 结果另以精确 head 核验。

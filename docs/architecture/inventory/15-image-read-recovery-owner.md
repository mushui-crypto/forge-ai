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

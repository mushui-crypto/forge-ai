# 批次派发的会话字段

基线 13d1d2b。ProductionBatchCoordinator.scan 向组合入口 index.ts 的 dispatchAgent 回调派发任务，唯一实现将 session 原样传给 DirectorService.submit。submit 通过 IdentityService.lockActiveSession 在事务内校验 id、userId、tokenHash，并用 session.id 检查批次归属和写入队列。普通 HTTP 调用方仍可传完整会话。另一支 startProductionFixture 本来就只接收这三个字段。controlBatch 等其他操作仍需要 expiresAt。

原 scan 读取 csrf_token、会话到期时间及用户邮箱、显示名、状态、创建时间、上次登录时间，再构造完整 PublicUser。方案一复用 IdentityService 的用户字段映射，仍需读取七个额外字段并处理批次 SQL 别名。方案二把回调和 submit 参数收窄至事务校验所用的三个字段，删除七个额外投影和整个用户映射。采用方案二，调用方无需重建任何删除的字段，回调中没有新增查询。SQL 继续连接用户、session、membership 并过滤 active、role、revoked_at、绝对与 idle 有效期，Director 保留事务内复核。HTTP 会话签发和 DTO 不在此次改动范围。

已有 pp-v11-batch HTTP、PG、生产批次和受控 provider 用例通过真实 dispatch 实现执行。新增断言观察回调后照常委托 submit，核对实际传入字段及 actor。为定向验证，在一次性副本使用自有 PG16.14 localhost:54347，把 fixture 的固定端口替换为该端口，并截取原测试至“零预算第二次尝试、先前批准产物仍获保留”的断言，保留套件首个 Skill 计量测试。迁移前两项通过；迁移后加断言、恢复变异后均为2通过/0失败/0跳过。只在副本恢复旧 scan，新增断言实际失败，多出 csrfToken、expiresAt、user。完整测试文件留在仓库；本地证据不覆盖后段图片、Chrome、RustFS、Linux 或生产部署。Node24.18.0，npm ci --offline --ignore-scripts、typecheck、lint（328个脚本语法检查）及生产 build 通过。

缓存候选另查 material-preview。ServerModeWorkspace 通过 invalidateMaterialPreview 作废素材，p085-assets-read-browser 也按此导出加载；该名称已经直接指向 invalidateMaterialResource。删除别名需迁移两处使用，无法删除第二个缓存或失效算法。保留别名；跨标签页身份变化和签名过期仍需另建行为基线。本批停在批次派发字段已完整迁移、原实现已删除的独立复审点。其他 API DTO、缓存跨页行为、日志关联和 UI 等范围仍开放。

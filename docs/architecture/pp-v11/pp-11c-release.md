# PP-11C 生产发布记录

**Production Plan V1.1 · Production Verified（受控项目）**。PR #75 已合并，两个阶段均已完成。正式批次入口仅对独立验收项目开放。

| 项目 | 实际结果 |
| --- | --- |
| 发布入口 | 已恢复 MBP 内网 SSH、生产 Compose、备份恢复、Caddy 写入控制和 Chrome 登录态。公网 SSH 在认证前断开，本次发布通过内网完成。当前无缺失的必要生产访问条件。 |
| 候选镜像 | `forge-ai:pp11c-275a23f3e079-runtime`，`sha256:53b8251ba6a431d0caae84be1d9c335cf1e50166f3ad14262b45fe7101f31146`。revision 为 `275a23f3e0792832b27d671e8cf72cef290b3945`。复用生产基础镜像。 |
| 正式镜像 | 合并提交 f8a486c8266e6bd5698d4bafc787e7cbd87eff3d 与候选提交的 Git 树一致。部署 forge-ai:f8a486c8266e-media，镜像 ID 为 sha256:825d2e46c4f0b46b9eeb0fc012576958a75c9e69ce59fc5cb8595ea5d8e6b64d。 |
| 数据库与回滚 | 校验生产归档并恢复到独立 PostgreSQL，045–048 将迁移账本从 39 条增至 43 条。已验证升级库上旧版 API 的登录态历史读取及候选版兼容性。生产切换后历史摘要与切换前一致。 |
| 副本与 Worker | 独立 Asset Worker 健康和鉴权通过。模拟 Provider 批次集成 2/2 通过，覆盖逐次预算、并发 2、依赖与成果确认、暂停、取消、恢复及未知结果保护。完成 Worker 拓扑、历史 Workflow、Agent Attempt、已确认成果和固定资产引用核验。 |
| 第一阶段 | Batch 关闭，发布 API、Worker、前端，核验数据库、业务 API、Canvas、Agent、Workflow 和 Asset。 |
| 第二阶段 | Batch 开启，仅限独立测试项目。项目外返回 403，项目内未登录返回 401，有权限会话返回 200。默认并发 1，最大 2，请求 3 被拒绝。启动、暂停、恢复、取消均经过正式入口。零预算任务终止，派发记录为 0。两个 Worker 均已运行。Fixture 关闭，FORGE_DIRECTOR_SEPARATE_CONTENT=false。 |
| 发布中恢复 | 首次第二阶段预检将已终止测试批次识别为在途任务，回退并恢复 Caddy。修正状态判断，在 Compose 切换后重新加载 Caddy，随后通过受控入口验收。 |
| 浏览器与数据范围 | 使用当前 Chrome 已登录身份。历史项目只读，写入和执行控制仅在独立项目进行。生产浏览器截图已在本次会话展示。全程未调用付费模型或启动《魂契》制作。 |
| 回归与 CI | 原全仓 793 通过、12 条件跳过、0 失败，Linux 33/33。合并提交的 [GitHub Actions](https://github.com/mushui-crypto/forge-ai/actions/runs/45826085507) 成功。 |

生产回滚资料保存在部署主机的私有备份目录。会话预检及失效恢复见 [AG-REC-03 发布流程](../ag-rec-03/README.md)。

迁移账本记录如下。

| 迁移 | SHA-256 |
| --- | --- |
| 045 | `866e9611abdf66c8c10afb735ba90033b20f229e2b08eaba2c99c0b8c530bdeb` |
| 046 | `96a22bcdb54b758987815dad68d434b65d90c0f29ae1cddc85f94c75e049430d` |
| 047 | `be3c46210d8e62e8e2addabe5e432c7b7d6ecdd292bca2e6c99b4be2cf74e873` |
| 048 | `dee129c848919932e8c3b680ae18271baadd9afb55eb92f18a67be39f0b7cb0d` |

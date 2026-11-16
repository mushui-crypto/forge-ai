# P0-02D｜最小业务烟测

本轮目标烟测 **Not Tested**。不在 macOS 或 Docker 上重复整轮 OOM，也不调用付费模型。命令只做语法检查，未运行容器脚本或向目标发请求。

| 核对项 | 可复用记录 | 获准目标等效环境的最小验证 |
| --- | --- | --- |
| 合成图片正常 Promotion | [P0-02C 201 与数据指纹](../p0-02c-mvp-recovery/06-test-evidence.md) | 授权测试项目提交一份合法 Output，保留 HTTP、版本和收据 |
| 固定版本及对象 | 同上及 [B2 数据](../p0-02b-image-promotion/pr-b2/05-data-integrity.md) | 读固定 ID、对象 Key／长度／SHA-256；按批准流程刷新或重启后读回 |
| 幂等 | [B2 恢复与重放](../p0-02b-image-promotion/pr-b2/04-recovery-and-idempotency.md) | 保留原请求体与原键；核对原版本、单条收据及零 Worker／模型新派发 |
| 越权拒绝 | [P0-02C 权限回归](../p0-02c-mvp-recovery/06-test-evidence.md) | 另一测试项目／无权限角色读和写拒绝，并验证无新增写入 |
| 受控失败 | [B2 正式矩阵](../p0-02b-image-promotion/pr-b2/03-formal-failure-matrix.md) | 优先以停用后一次拒绝覆盖，哈希核对失败前后固定版本、对象、引用和收据 |
| 故障降级及日志 | [正式链路](../p0-02b-image-promotion/pr-b1/02-failure-correlation-design.md) | 验证可识别图片错误，健康、文本与已有资产仍可访问；已进入 Worker 的授权合成请求关联 requestId、taskId、Invocation ID 和状态 |

## 脚本离线审计

- 本地 worktree 的 `sh -n scripts/p09-oom-acceptance/run-isolated.sh`、`sh -n scripts/p09-oom-acceptance/formal/setup.sh`、`node --check scripts/p09-d1-deployment-probe.mjs` 均退出 0。
- runner 创建私有 Docker systemd／PG／RustFS，`admin` 验证隔离 CLI，`recovery` 含极端故障回归，本轮无需重新执行。 [runner](../../../../scripts/p09-oom-acceptance/run-isolated.sh)
- D1 deployment probe 执行时会尝试创建测试 cgroup，只覆盖 D1 的开发探测路径。目标只读核对使用现有 unit 和 cgroup 状态。 [D1 探针](../../../../scripts/p09-d1-deployment-probe.mjs)

## 2026-11-17｜授权的 Mac 等效夹具烟测

仅在独立 P0-02D checkout 执行 `FORGE_OOM_TEST_IMAGE=forge-output-worker-systemd scripts/p09-oom-acceptance/run-isolated.sh l2`，采用已缓存 Linux 镜像和正式 systemd 装配。首轮发现只读源码挂载缺少 `node_modules` 子挂载点，未启动验收，补建本地忽略的空目录后复跑。有效运行 **6 passed / 0 failed / 0 skipped**，含父测试。

合成 PNG Promotion 201，固定版读回，原地版本更新被拒，跨项目 GET/POST 404。两种断开路径中新图 503，13 张项目表与 RustFS 指纹不变，健康 200，旧固定版本可读。停用 ingress 期间合成文本 Run 和文本 Promotion 成功。恢复后的同键回放零新派发，模型调用 0。未重开 OOM，也未扩大到实际生产。

[结构化证据](evidence/mac-fixture.jsonl)；受控本机原始日志位于 `/Users/dq/Desktop/forge-p002d-evidence/mac-fixture.log`，SHA-256 `ea012e0fde7b3f5ea3d829eb0c46c032ff9b9e96286daa465a262690e51bdd29`。

### 原始运行的 Case ID 与定位

下列标识用于索引历史 TAP 子测试及机器事件。共同执行环境为上述 Mac Docker Desktop／LinuxKit aarch64／systemd、独立 PG/RustFS，构建 `ddef7dfe3ba0e45c215d82fc5604e4e627a0fcaa`。共同命令为上述 runner `l2`，退出码 0。TAP 对子测试记录 `ok` 及总退出码，CLI 子命令的独立退出码见事件中的 `result.exit`。该次未给每个断言输出单独行的地方保留到用例粒度。

| Case ID | TAP 与机器事件 | 关键结果与数据指纹 |
| --- | --- | --- |
| LEGACY-01 | `ok 1`，`case:normal`，`admin.case:inspect-active/recover-active` | 正常 201，`beforeWrites/afterWrites` 各增加一项，活动 decoder 拒绝恢复。限额及实现哈希见 `preflight` |
| LEGACY-02 | `ok 2`，`case:monitor-uncertain/admin-blocked`，`admin.case` | 两次受控 503、监控拒绝、活动 API 和残留 UID 拒绝，锁定时写入计数保持原值，`admin.data:before` 为原始指纹 |
| LEGACY-03 | `ok 3`，`admin.concurrent`、`admin.audit` | 并行恢复一次成功，`archiveSha256` 对应原 latch |
| LEGACY-04 | `ok 4`，`case:admin-recovered`，`admin.data:after` | 恢复 201，重放沿用 `versionId`，表与对象指纹见 `admin.data` |
| LEGACY-05 | `ok 5`，`l2.scope`、`l2.disabled`、`l2.text`、`l2.rollback` | 跨项目 404、新图 503、文本 201、固定版本不变，表／对象指纹见 disabled 与 rollback |
| LEGACY-06 | 外层 `ok 1` 与 TAP 汇总 | 汇总以上五项，表／对象与审计指纹沿用子测试，无独立数据指纹 |

## 2026-11-17｜收尾运行

| Case ID | 本轮执行 | 退出码与结果 |
| --- | --- | --- |
| CLOSEOUT-L2 | Mac worktree：`FORGE_OOM_TEST_IMAGE=forge-output-worker-systemd scripts/p09-oom-acceptance/run-isolated.sh l2` | 0，6 通过、0 失败、0 跳过（含父测试）；先行运行同计数 |
| CLOSEOUT-REGRESSION | Mac worktree：`FORGE_OOM_TEST_IMAGE=forge-output-worker-systemd scripts/p09-oom-acceptance/run-isolated.sh regression` | 0，35 通过、0 失败、0 跳过，含独立 PG／RustFS Output Card 回归 |
| CLOSEOUT-FEEDBACK | Mac worktree：`node --experimental-strip-types --test scripts/p002c-image-promotion.test.mjs` | 0，2 通过，覆盖同会话保留请求体与幂等键、用户可读错误。UI 与正式 HTTP 路由的关联见 `WorkflowOutputCards.tsx` |
| CLOSEOUT-LOCAL | Mac worktree：`npm run lint`、`npm run typecheck`、`npm run build` | 全部退出 0 |
| CLOSEOUT-HOST-SUITE | Mac worktree：`npm test` | 1，315 通过、38 失败、22 跳过。宿主 checkout 未配置专用测试库，失败包括缺测试连接配置、PG 不可用等。相关路径以隔离回归补证；不使用已有开发数据库重跑整套 |
| CLOSEOUT-STATIC | Mac worktree：`git diff --exit-code` 比对 P0-02C 与收尾 API、Worker、迁移范围 | 0。跨构建动态回退与 OOM 整轮均未执行 |

收尾运行源码 `79882f364849cb048916c79abc38e26beedb4adf`。[机器证据](evidence/closeout-fixture.jsonl)记录了 runner 退出码、用例、环境、表指纹和对象指纹。完整 runner 日志为受控文件 `/Users/dq/Desktop/forge-p002d-evidence/closeout-final.log`，SHA-256 `b1bd73f97e2f36224c2d5e87753f524156dc520c965807eec8f7546ace043442`。同目录保留 `closeout-attempt1.log`、`closeout-regression.log`、`closeout-feedback.log` 和本地检查的原日志。

在途请求定位使用 HTTP `42387089-655f-498d-bc4e-44202df1398f`、broker task `8493b9b6-f8f5-4011-9189-2fb0e44f82b3`、systemd Invocation ID `232c1865f11d4380a7546038bacd467f`。事件 `l2.inflight` 记录 9 条 AssetVersion、14 条项目收据、3 条 TaskRun，停用前后数量和完整表指纹相同；RustFS 对象 Key、长度、SHA-256 相同。`l2.card.restored` 记录恢复后的一次显式同键提交，以及后续零派发的回放。

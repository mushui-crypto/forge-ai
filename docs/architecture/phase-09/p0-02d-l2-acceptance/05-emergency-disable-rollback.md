# P0-02D｜紧急停用、恢复和回滚

实际演练 **Not Tested**。执行者为获准的目标等效环境值班发布管理员。若选择原仓库单机 systemd 拓扑，候选专用服务为 `forge-media-promotion.service`；实际服务名、配置注入与 reload／rollout 方式在目标核对后填写。命令仅用于该获准等效环境。 [现行基线的停用设计](../image-promotion-v1-mvp-production-release-gate.md)

| 阶段 | 动作及验证 |
| --- | --- |
| 准备 | 记录部署构建、脱敏开关指纹、已批准回退配置、所有副本、请求基线、对象与收据指纹。区分现有 Receipt 重放和新媒体验证。 |
| 紧急停用 | 在确认只有专用 ingress 受影响时使用 `sudo systemctl stop forge-media-promotion.service`；若只批准持久配置路径，则按部署流程移除所有 API 副本的 `FORGE_PROMOTION_WORKER_SOCKET` 并使其生效。核对服务管理器和调度器不会把停用副本重新拉起。 |
| 排空与核对 | 在途已验证请求可能在停用后提交。记录预期事务终态和既有 Receipt。普通 Output 与 Output Card 的新图片请求应失败关闭，无部分写入。健康、文本和已有资产读取继续通过。 |
| 恢复 | 恢复已批准的 socket 配置。在适用的目标 systemd 装配执行 `sudo systemctl start forge-media-promotion.service`，或用目标审批过的发布流程恢复副本。保留既有 latch 规则；存在隔离事件时先走 CLI 证据流程。以新合成请求、固定版本及同键回放验证恢复。 |
| 回滚及失败回退 | 任一校验失败时保留入口停用并保留日志与数据；按已演练的部署流程回滚至批准的构建／配置，核对迁移兼容、已有版本、Receipt、对象及授权读。禁止以回退整库来掩盖部分提交。 |

socket 缺失或不可达在代码中映射为 503；此行为与已提交 Receipt 回读可以并存。目标仍需实际运行两条发布基本路径并记录采用哪种停用方式、全部副本覆盖和恢复证据。 [Worker 适配器](../../../../server/src/modules/workflow-runtime/promotion-worker.ts)

## 2026-11-17｜Mac 夹具实测范围

在无活跃 decoder、无 latch 的夹具中执行专用 ingress 的 stop，确认 unit inactive 且 socket 消失。新普通 Image Output 503、无新 Worker 派发和写入；API 健康与固定版本读取持续可用，文本 Promotion 201。start 恢复 socket 后新图片 201。另将同构建 API 以无 socket 配置启动并确认新图片 503，然后恢复原 socket 配置再次启动，通过新请求 201 及同键重放验证配置回滚。未测试已进事务的请求排空、Output Card 停用或跨构建回退。 [演练事件](evidence/mac-fixture.jsonl)

## 2026-11-17｜收尾实测

- **Output Card 急停。** 在正式已确认的 Output Card 版本上，以 UI 使用的 `/workflows/output-cards/{card}/versions/1/items/{output}/promote` 路由先提交成功。停止专用 ingress、另以无 socket 配置启动夹具 API 时，新命令均获 503 `MEDIA_WORKER_UNAVAILABLE`，没有新增派发或持久化写入。两个窗口中健康 200、固定资产版本可读、合成文本 Promotion 201。恢复后分别重试原请求体和幂等键，得到 201，再次重放返回同一版本与响应，Receipt、版本和派发均保持不变。用户提示由现有 Output Card 错误映射和独立前端单测验证。
- **在途请求。** 通过已有 `hold` 同步点，在 broker 和 decoder 启动证据齐全后、业务提交前停止 ingress。HTTP 终态 503。broker 在 ingress 上游连接关闭后记录 `Cancelled` 并清理 decoder；此结果适用于专用 ingress 停用场景。停止前后的 13 张表、对象键、长度和 SHA-256 一致，保留原固定资产读取。原请求只派发一次，恢复后同键显式重试完成一次新提交，随后重放无派发或写入。
- **同构建配置回退。** 停止夹具 API、以无 socket 配置启动并验证失败关闭，再恢复原 socket 配置并启动。验证普通 Output 与 Output Card 新请求、既有版本、Receipt 及同键重放。Linux 命令和 API 生命周期在[已验证的测试装配](../../../../scripts/p09-oom-acceptance/formal/l2.mjs)，机器记录见[收尾证据](evidence/closeout-fixture.jsonl)。真实部署的副本管理流程与故障回退动作沿用上表，须以目标配置核对。

### 跨构建静态审计

在独立 Mac worktree 比对 P0-02C merge `ebda2bf03bb267a9a280105d77269e0b44bc3a71` 与实测源码 `79882f364849cb048916c79abc38e26beedb4adf`。命令 `git diff --exit-code ebda2bf HEAD -- server/src/persistence server/src/modules/workflow-runtime server/src/api/business-router.ts scripts/p09-media-worker package-lock.json` 退出 0。范围包括仓库所列迁移（最高 033）、AssetVersion 读契约、Receipt 查询与唯一键、Promotion 路由和 Worker 协议。此分支只增加验证和文档，实测构建范围没有引入上述契约差异。真实部署迁移、旧镜像混跑及跨构建恢复保持 **Not Tested**。发布前使用具名批准的 API/Worker 构建对、已应用迁移和已审批的回退策略逐项核对，策略禁止用整库回退覆盖已提交资产或 Receipt。

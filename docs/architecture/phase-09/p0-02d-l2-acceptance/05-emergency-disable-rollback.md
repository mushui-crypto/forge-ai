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

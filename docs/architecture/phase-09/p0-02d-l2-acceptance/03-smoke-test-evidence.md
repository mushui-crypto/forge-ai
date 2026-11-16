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

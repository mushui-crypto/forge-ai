# P0-02B PR-B｜最小待办

## P1｜正式 Worker 的 OOM 分类、关联与故障接缝

- **问题与复现**　通过正式 ingress 分别造成 decoder cgroup OOM、普通 SIGKILL、超时。目前 OOM 和普通退出均可在 API 汇总为 MEDIA_WORKER_UNAVAILABLE。正式链路的 taskId、unit Invocation ID、叶组/内核时刻与 latch 清理缺同一条可审计记录。
- **影响与证据**　Image Promotion 的故障排查和回放决策；PR-A 已关联 HTTP requestId 和测试 peer 的 decoder taskId、实际内核计数，正式链路证据缺失。参见 [现状审计](01-current-state-audit.md)和[实际证据](03-oom-evidence.md)。
- **修复**　在现有 broker 生命周期内记录有界、无敏感信息的结构化事件，将 taskId/sourceDigest 与 unit Invocation ID、cgroup、OOM counter 或 unit Result、退出及清理绑定。正式隔离测试部署使用本地受控接缝，保留真实 UID、socket、沙箱和资源限制；零网络触发入口。现有公共错误保持兼容。
- **迁移与契约**　无需 DB 迁移或冻结契约变更，沿用现有日志及错误码。
- **验收与门禁**　同一 POST 可审计到对应 OOM 和清理；普通 SIGKILL、超时为独立对照。阻断生产准入。

## P1｜正式链路短窗口可用性与回放恢复

- **问题与复现**　在隔离 Linux 服务环境使用正式 ingress/broker，按 OOM-01～04 复跑。PR-A 在 decoder 叶组采集到内核 OOM，受当前采样和装配限制，正式 OOM 到清理之间的业务可用性、无残留锁与恢复仍待验证。
- **影响与证据**　生产同机 API 的短时可用性、失败后原命令安全重提及新请求恢复。参见 [生产方案](../p0-02-decoder-oom-acceptance-plan.md)和[门禁矩阵](04-gate-matrix.md)。
- **修复**　在通过资源预检的隔离 Linux 环境部署既有单元，使用独立探针和统一单调时钟（含 boot ID）。先空载演练覆盖时序，再关联内核事件和 unit 清理。复用快照比对，校验正式 latch、名额和 cgroup 清理，顺序验证同键和新键请求及固定版本读取。
- **迁移与契约**　无需 DB 迁移或冻结契约变更。生产发布阈值由独立验收确定。
- **验收与门禁**　故障窗口实际观察主 API、非 Promotion 只读 API 和 PG；OOM 后原业务行、对象与收据无差异；正式清理完成后一个新请求 201、一个新版本、一个收据，重放无重复。如出现主 API 不可用、部分提交或不可安全恢复，停止并登记 P0。阻断生产准入。

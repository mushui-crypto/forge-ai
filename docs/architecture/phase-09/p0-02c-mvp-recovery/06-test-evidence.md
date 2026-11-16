# P0-02C｜测试证据

隔离测试使用工作区锁文件匹配的 `FORGE_OOM_TEST_IMAGE=forge-output-worker-systemd`、LinuxKit arm64、systemd 252、真实 PostgreSQL 17 和 RustFS。主 API 使用独立 UID 与 cgroup。Chrome 使用本机 390 px 视口、真实组件与受控 HTTP fixture；浏览器中断模拟已提交但响应未送达。

| 命令或试验 | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: |
| `scripts/p09-oom-acceptance/run-isolated.sh admin` | 5 | 0 | 0 |
| `FORGE_PROBE_INTERVAL_MS=20 scripts/p09-oom-acceptance/run-isolated.sh recovery` | 11 | 0 | 0 |
| `scripts/p09-oom-acceptance/run-isolated.sh oom` | 5 | 0 | 0 |
| `scripts/p09-oom-acceptance/run-isolated.sh regression` | 35 | 0 | 0 |
| `node --experimental-strip-types --test scripts/p002c-image-promotion.test.mjs` | 2 | 0 | 0 |
| `node --experimental-strip-types scripts/p002c-image-promotion-browser.mjs` | 1 | 0 | 0 |
| `npm run typecheck`、`npm run lint`、`npm run build` | 3 | 0 | 0 |

Node 计数含父测试。定向回归还运行 D1 内层 B04 49 项。首次 recovery 在超时前捕获宿主资源压力，6 通过、2 失败，立即停止并保留记录；压力回落后串行复跑通过。浏览器首次脚本在 reload 后读取上一页面 DOM，改为等待新文档后通过。未在真实用户数据、正式目标部署或外部 Provider 上运行。

CLI 测试包含无 latch、活动叶组、监控不可用、启动预算尚未恢复、专用 UID 残留进程、已停 decoder 但 API 尚运行等状态。测试停稳 API 后读取 Safe，两个并发 recover 仅一个归档成功；审计中的 SHA-256 与保存的原事件一致。恢复后新请求 201，同键重放无新派发，13 张项目表和桶对象指纹核对成功。非 root 命令退出 2。

真实 Broker 截止、普通 SIGKILL、五次真实 OOM、不确定 latch 及 HTTP 客户端取消后的后台继续处理均进入回归。固定版本、跨项目权限和卡片图片追加版本的原键重放通过。真实付费模型调用 0。

Not Tested 为目标部署上的恢复、真实逃逸残留 decoder、broker 暴力退出后的完整 CLI 恢复、跨浏览器会话未确认卡片操作和原生像素计算 OOM。旧短窗口缺口保留。

[结构化事件](evidence/case-index.jsonl)包含命令前后、恢复审计、数据库和 RustFS 指纹。完整原始日志保存在本机权限 0700 的 `/Users/dq/Desktop/forge-p002c-evidence`，由[清单](evidence/manifest.json)记录哈希。

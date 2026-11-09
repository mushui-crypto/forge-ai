# C2-R1 独立 Chrome 验收

在临时 Chrome Profile 和真实 IndexedDB / Web Locks 中运行 `node scripts/canvas-c2-r1-browser.mjs`：

- 上传、刷新、共享、替换、删除和项目隔离通过。
- 素材暂存后注入中断，刷新页面后后台自动检测并恢复，Canvas 显示图片。[自动恢复](r1-01-auto-recovery.png)
- 损坏暂存 Blob 后刷新，页面展示恢复失败；测试修复原 Blob 后点击重试，原操作成功。[失败](r1-02-recovery-failed.png) / [重试](r1-03-recovery-retried.png)
- 在刷新前检查 120 条待恢复记录；刷新后检查所有 120 条已完成，各 120 个独立对象和素材，无重复。[分页恢复](r1-04-pagination-120.png)
- `node scripts/canvas-c2-r1-fault-browser.mjs`：真实 Chrome 注入 QuotaExceededError 与 Guard 失效，分别验证回滚和恢复。
- `npm run test:browser`：C1 CanvasObject → Agent → TaskRun → Asset、重复提交、刷新和项目隔离通过。首次一次运行在“确认执行”步骤未找到可用按钮，第二次完整通过；没有删除或跳过用例，首次失败未定位到确定原因。

浏览器故障注入通过测试脚本控制，素材修复不是产品内置备份恢复功能。

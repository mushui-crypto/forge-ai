# 独立 Chrome 验证

`node scripts/canvas-c3-browser.mjs`：真实页面预置旧 Canvas Key、验证无读写及原值保留；创建文本、修改坐标、撤销和重做并核对 Service；刷新；创建关联 Agent Task；上传素材并保存正式资产，核对 Asset.source/MaterialRef；切换 Ashfall；正常关闭 Chrome 后重启同一独立 Profile，核对 Document ID、MaterialRef 和任务；生成正式 Mock 结果；撤销/重做创建后刷新并检查唯一对象。通过。

截图：[撤销重做](01-undo-redo.png)、[刷新](02-reload.png)、[Agent](03-agent.png)、[正式素材资产](04-material-asset.png)、[隔离](05-isolation.png)、[浏览器重启](06-browser-restart.png)、[正式 Mock 输出](07-formal-agent-output.png)。

`node scripts/canvas-c3-conflict-browser.mjs`：其他写者先提交后，页面保存 revision 冲突提示且保留服务端值，重新读取成功；[截图](08-revision-conflict.png)。

`node scripts/canvas-c2-browser.mjs`、`node scripts/canvas-c2-r1-browser.mjs` 与 `node scripts/canvas-c2-r1-fault-browser.mjs`：图片共享、替换、删除保留素材、恢复及配额/Guard 注入通过。`npm run test:browser` 的 C1 回归、`npm run test:browser:project` 与 `npm run test:browser:p045-b04` 服务/Workflow 回归通过。

排查中发现撤销/重做快照时序与草稿 ID 选择状态错误，均已修复并重跑通过；重启脚本使用 Chrome 正常关闭，直接终止进程不能保证 UI 项目偏好刷盘。一次故障脚本在页面导航前导入模块失败，现等待页面就绪后通过。故障为注入，不是实际磁盘耗尽或浏览器抢占锁。

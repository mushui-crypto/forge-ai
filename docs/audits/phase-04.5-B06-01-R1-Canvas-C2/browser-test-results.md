# 真实 Chrome 结果

使用独立临时 Chrome Profile，1440×900，执行 `node scripts/canvas-c2-browser.mjs`：上传图片并刷新；复制对象共享同一 Material ID 并刷新；替换图片并确认旧素材可读；删除对象并确认素材可读；切换 Ashfall 确认画布为空；另在独立数据库注入暂存后中断，刷新后通过 OperationRecoveryService 恢复并幂等重放。以上通过。

截图： [上传](01-upload.png)、[刷新](02-reload.png)、[共享](03-shared.png)、[替换](04-replaced.png)、[项目隔离](05-project-isolation.png)。

`npm run test:browser` 的现有 Agent/C1 流程通过：创建关联任务、输出资产、重复点击、刷新恢复和项目隔离。未对浏览器内缺失/损坏素材、配额、Web Lock 失效及 UI 中断恢复按钮分别做 Chrome 故障注入；不以底层或 Mock 测试代替这些场景。

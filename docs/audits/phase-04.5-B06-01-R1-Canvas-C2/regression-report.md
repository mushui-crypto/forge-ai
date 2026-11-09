# 回归结果

- `npm test`：109 项通过，0 失败，0 跳过（含 7 项 C2 自动化测试）。
- `npm run typecheck`：通过。
- `npm run lint`：通过。
- `npm run build`：通过，最大 JS 490.79 kB，未出现 500 kB 告警。
- `npm run test:browser`：既有 Agent/C1 浏览器回归通过。
- `node scripts/canvas-c2-browser.mjs`：独立 Chrome 场景及服务恢复通过。

历史 MaterialStorage 测试调用已适配新增的必填 fileName:null；原测试断言未削弱。初次回归暴露 C1 静态图片上下文丢失，修正后 C1 测试通过；临时 Blob URL 不传入 Agent 任务。

## C2-R1（2026-11-09）

`npm test`、`npm run test` 均为 117 通过，0 失败、0 跳过；`npm run typecheck`、`npm run lint` 和 `npm run build` 通过，最大 JS 492.69 kB，无 500 kB 告警。独立 Chrome 的 R1 页面、120 条队列和故障注入脚本通过；C1 浏览器回归首次一次失败，重跑完整通过，见 final-browser-acceptance.md。

# B04 回归报告

## 本轮质量门禁

- `npm test`：92/92 通过，0 失败、0 跳过。
- `npm run typecheck`：通过。
- `npm run lint`：通过。
- `npm run build`：通过；1714 modules；主入口 JS 467.28 kB（gzip 144.41 kB），低于 500 kB 提醒阈值。
- `npm run test:browser:p045-b04`：独立 Chrome 7 个 PASS 检查点。

## 既有阶段浏览器回归

B04 最后改动集中在 Service 层及独立 B04 测试脚本；本轮没有改 B01/B02/B03 Repository、Database、IDB 或 Lock Manager。本轮未重跑以下既有脚本，其最新留存结果仍为各阶段报告中的 PASS：

- B01：独立 Chrome Web Locks/基础设施场景；见 `docs/audits/phase-04.5-B01/`。
- B02：独立 Chrome IndexedDB、ID/素材/Pin 与存储错误场景；见 `docs/audits/phase-04.5-B02/`。
- B03：`npm run test:browser:p045-b03` 六项独立 Chrome Repository 场景；见 `docs/audits/phase-04.5-B03/browser-test-results.md`。
- 原有 Agent、P05 和 Phase 02–04 浏览器审计在 B01/B03 报告中记为通过；不是本轮新增运行结果。

## 用户数据和旧页面

本轮未修改 `src/App.tsx`、Phase 03/04 页面或旧 localStorage Key；未执行迁移、删除、覆盖或数据源切换。旧 UI 仍未受新 Service/Write Guard 接管，跨页面读写统一尚未实现。当前验证只证明新 Service Graph 可用，不代表旧 UI 回归路径已改接新 Service。

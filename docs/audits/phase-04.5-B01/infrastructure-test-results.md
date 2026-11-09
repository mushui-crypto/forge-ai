# 基础设施测试结果

日期：2026-11-08。

| 命令 | 结果 | 范围 |
|---|---|---|
| `node --experimental-strip-types --test scripts/infrastructure.test.mjs` | 通过：7 项，0 失败，0 跳过 | Result、作用域、ID、模拟锁、Guard；每项包含多个正反断言 |
| `node scripts/infrastructure-browser.mjs` | 通过 | 隔离 Chrome 真实 Web Locks：双标签同项目竞争/超时，不同项目和全局锁并行、作用域检查、嵌套复用、正常释放、持锁页刷新释放、`steal` 抢占后的失效和 recoveryId |
| `npm run typecheck` | 通过 | 仓库 TypeScript 类型检查 |
| `npm run lint` | 通过 | 仓库 ESLint |
| `npm run build` | 通过 | TypeScript 和 Vite 生产构建；主 JS 467.28 kB |
| `npm test` | 通过：55 项，0 失败，0 跳过 | 原有 48 项及新增 7 项 |
| 原有三套浏览器回归 | 通过 | Agent、P05，以及隔离副本中的 Phase 02–04 审计（18 项）；详见 regression-report |

模拟测试中的 Web Locks 不可用、锁提供者拒绝、释放异常与回调抛错不冒充真实浏览器故障；真实浏览器测试覆盖抢占和页面刷新导致的锁失效，不声称完成 IndexedDB 崩溃恢复或真实 release 异常注入。最终原有浏览器回归结果见 regression-report。

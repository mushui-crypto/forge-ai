# G1 工程回归

| 命令 | 结果 |
|---|---|
| `npm test` | PASS，156 tests；0 failed / skipped |
| `npm run test` | PASS，156 tests；0 failed / skipped |
| `npm run typecheck` | PASS |
| `npm run lint` | PASS |
| `npm run build` | PASS，Vite production build 完成 |
| `npm run test:browser:g1` | PASS，独立 Chrome G1 A–P 与窄屏场景 |
| `npm run test:browser:e1` | PASS，Agent / Task 页面回归 |
| `npm run test:browser:f1` | PASS，Workflow 页面回归 |
| `npm run test:browser:d1` | PASS，Asset 生命周期 D1 A–L 回归 |

Production bundle：最大的入口 JS chunk 为 470.51 kB（gzip 146.72 kB），低于 Vite 500 kB 提示线；ReviewWorkspace 单独 chunk 为 6.16 kB。

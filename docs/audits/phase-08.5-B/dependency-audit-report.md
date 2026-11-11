# npm Dependency Audit

## 检查结果

- `npm audit --json`：10 个 moderate 告警，全部由同一条 minimatch advisory 传递关联；不是 10 个不同 CVE。
- `npm audit --omit=dev`：0 vulnerabilities。
- 当前漏洞节点：`minimatch@10.2.6`，GHSA-g3hv-75wg-m249 / CVE-2026-118764。修复版本为 `11.0.1`；漏洞条件是使用 `optimizationLevel >= 2` 解析攻击者可控的 glob pattern，导致 pattern expansion 的 CPU/内存放大。[GitHub Advisory](https://github.com/advisories/GHSA-g3hv-75wg-m249)

## 依赖路径

| 根依赖 | 安装版本 | 受影响路径 |
|---|---:|---|
| `eslint`（dev dependency） | 10.14.0 | `eslint → minimatch`；并经 `@eslint/config-array@0.23.5 → minimatch` |
| `@eslint/js`（dev dependency） | 10.0.1 | 与 `eslint@10.14.0` 配套；npm 将其计为传递受影响项 |
| `typescript-eslint`（dev dependency） | 8.72.1 | `typescript-eslint → @typescript-eslint/{eslint-plugin,parser,type-utils,typescript-estree,utils} → minimatch@10.2.6` |

npm audit 输出的 10 个 affected nodes 为 `@eslint/config-array`、`@eslint/js`、`@typescript-eslint/eslint-plugin`、`@typescript-eslint/parser`、`@typescript-eslint/type-utils`、`@typescript-eslint/typescript-estree`、`@typescript-eslint/utils`、`eslint`、`minimatch`、`typescript-eslint`。根本问题只有 minimatch 版本低于上游修复版本。

## FORGE AI 实际风险判断

这些路径全在开发和 Lint 工具链，不进入浏览器或 Node 生产依赖；生产依赖审计为零。已知触发条件还要求高阶 glob 优化和不可信 pattern 输入。本项目运行时不会把浏览器/用户输入传入 minimatch；剩余风险是有人在不可信仓库配置或脚本模式下运行受影响的开发工具，可能造成开发/CI 资源耗尽。此结论是结合安装图和应用运行路径作出的风险判断。

## 最小修复方案与本轮决策

当前受影响上游依赖声明 `minimatch ^10.2.x`，patched version `11.0.1` 是主版本跨越。npm 自动修复方案会把 `eslint` 从 10 降回 9.39.5，并可能改变 `typescript-eslint` 版本；用 overrides 强行把 minimatch 11 塞进依赖声明 `^10` 的 ESLint/TS-ESLint 子包也属于不兼容主版本覆盖。

**本轮未改这些依赖。** 在无生产依赖暴露、无用户输入触发路径且当前 lint/工程检查通过的前提下，强制降级/覆盖的破坏风险大于开发工具的实际风险。最小安全处理是维持现有版本，跟进 ESLint/TypeScript-ESLint 发布兼容 minimatch 修正版后做定向升级，并重复运行 `npm audit`、`npm run lint`、`npm test`、`npm run typecheck` 与 `npm run build`。本轮未运行 `npm audit fix` 或 `npm audit fix --force`，未为审计升级任何依赖。

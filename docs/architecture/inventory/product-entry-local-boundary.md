# 产品入口与旧 Local 写入的边界

## 决策

`index.html` 的唯一程序入口是 `src/main.tsx`。根路由挂载服务端工作区，`/admin` 挂载站点管理，其余路径显示未找到。使用旧模式参数访问根路由时清除 `mode`、`phase03`、`forge-reset`，保留邀请参数与锚点。

Item29 沿这个入口的内部运行时模块引用查找旧 Local 运行时、服务入口与 facade、IndexedDB 管理器、旧资产仓储、旧仪表盘写入及开发重置工具。命中时报告完整导入链。模块名单以 `scripts/item29-dependency-snapshot.mjs` 为准。静态、懒加载和重导出使用现有解析器，纯类型边和从测试入口出发的路径可以保留。

只检查根文件的直接导入会遗漏实际的间接路径。在 `fc7bc02` 中，服务端工作区通过 `useServerCanvasController → repository/shared` 触达 IndexedDB 模块；这证明模块引用可达，不能据此推断已写入。本检查基于 PR120 的 `4c40046`，该批已移除这条依赖。全局禁止浏览器存储则会误伤画布视图偏好与操作恢复意图。

## 保留契约与验证

`scripts/lib/local-canvas-history-fixture.tsx` 显式挂载旧运行时，用于画布历史与文本回归。旧资产仓储仍允许显式快照、迁移、中断恢复及回滚，开发重置仍按预览的键清理。这些契约不赋予产品页面导入旧写入工具的权限。旧数据保留期限和兼容入口退役时机仍需产品决策。

- `node scripts/item29-dependency-snapshot.mjs /tmp/forge-dependencies.json --check` 核查实际模块图。
- `node --test scripts/item29-dependency-snapshot.test.mjs scripts/product-entry-browser.test.mjs` 验证直接与间接依赖识别、类型和 fixture 例外，以及构建产物在浏览器中的路由与历史值保留。浏览器还解析源 HTML，核对实际脚本入口与图检查使用的入口相同。
- `node --experimental-strip-types --test scripts/p045-assets.test.mjs scripts/p045-b06-01.test.mjs` 核对历史数据合同。模块图无法判断任意运行时生成的代码或用户数据；浏览器用例使用已退出登录的 API 替身。

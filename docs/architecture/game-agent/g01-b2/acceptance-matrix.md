# G01-B2 验收矩阵

验收日期为 2026-11-23（Asia/Shanghai）。新增 fixture 在一次性 PostgreSQL 17 中写入持久化证据。真实 Chrome 通过 CDP 驱动 Vite 页面和实际 HTTP API。API 进程注入测试数据库连接，Runner 未启动。没有调用真实模型、图像生成或收费接口。

- HTTP 证据入口为 `scripts/g01-b2-trace.test.mjs`。
- 浏览器证据入口为 `scripts/g01-b2-trace-browser.mjs`，每项断言输出 `Passed · <操作>`。用独立 Chrome profile，支持 `CHROME_BIN`。
- 两者复用 `scripts/g01-b2-trace-fixture.mjs`。通过 `DATABASE_URL_TEST` 指向一次性数据库。

| # | 验收项 | 结论 | 可复核证据 |
| --- | --- | --- | --- |
| 1 | Director 直接回复 | Passed | HTTP 检查消息授权、零 Tool、回复提交。Chrome「Director 直接回复」。 |
| 2 | Director Tool 成功，资源可访问 | Passed | HTTP 检查已提交对象及 Canvas 权限。Chrome「Director 成功执行工具」「Director 成功产物」。 |
| 3 | 待确认 Plan 无 Run | Passed | HTTP Task 详情和列表，检查 revision 及空 Run。Chrome「待确认 Plan 深链」。 |
| 4 | 确认指定 revision 后多步骤 | Passed | HTTP 校验 revision 1 和两个步骤绑定。Chrome「正式 Task 确认和多步骤」。 |
| 5 | Tool 失败定位 | Passed | HTTP 校验安全错误码。Chrome 定位按钮将焦点移到已展开失败节点。 |
| 6 | 回复失败保留已提交产物 | Passed | HTTP 校验失败回复和可用产物并存。Chrome 点击产物后收到受保护的 Canvas 200，验证对应对象 ID。 |
| 7 | Run paused / Job outcome_unknown | Passed | HTTP 分开断言两个状态。Chrome 同页显示已暂停和上游结果未知。 |
| 8 | pending 派发证据不足 | Passed | HTTP 检查完成时间缺失。Chrome 展开节点显示「派发证据不足」。 |
| 9 | 历史缺 model/usage/stepIndex/费用 | Passed | HTTP 验证 null、覆盖分母和未确认关联。Chrome「历史缺用量」「历史缺 stepIndex」。 |
| 10 | 多图候选及局部失败 | Passed | HTTP 断言批次失败、工具父关联与 slot 1/3。Chrome 展开对应工具、图像调用和候选位置。逐图未提交的原因目前没有运行时证据。 |
| 11 | 取消与恢复 | Passed | HTTP 校验事件序列。Chrome「控制与恢复事件」。取消节点文案指向本地状态与费用未对账。 |
| 12 | 跨项目 Trace 和产物权限 | Passed | HTTP：跨项目 Run/Task 404，外部成员读取 Canvas 404，混入外部项目的产物引用没有 href 或外部 ID。 |
| 13 | 未授权直访 | Passed | HTTP：未登录 401、其他项目用户和 editor 404、admin 可读、关闭开关 404。Chrome 权限改变后直接打开详情显示不可用，入口消失。 |
| 14 | DTO、访问日志和网络响应脱敏 | Passed | HTTP 注入敏感哨兵、危险参数名和伪造路径标识，断言响应与日志不含哨兵。Chrome 复查响应。 |
| 15 | 筛选、分页、同时间稳定和响应上限 | Passed | HTTP 以微秒相同的时间构造 62 行并跨页去重，验证状态、日期、ID、limit 和详情 200 条上限。Chrome 前后翻页与筛选空态。 |
| 16 | 语义标记仅在页面内存 | Passed | Chrome 标记、刷新、校验标记消失，同时比较前后 PostgreSQL Invocation payload。 |
| 17 | 加载、空态、权限、删除、关联、窄屏、键盘 | Passed | Chrome 延迟请求和 503 注入、错误重试、空态、权限撤销、删除后缺失、关联未确认、390px 区域宽度、节点焦点和 Tab。 |
| 扩展 | RustFS/S3 图片实际预览与资产版本跳转 | Not Tested | 本轮新增 Chrome fixture 使用画布对象验证产物权限与导航。素材走现有项目素材预览，浏览器 fixture 的部分图像候选没有上传图片。 |

## 命令和结果

- `npm run typecheck`、`npm run lint`、`npm run build` 通过。Vite 报告主工作区 chunk 超过 500 kB 的提示。
- 独立数据库中执行 `node --experimental-strip-types --test scripts/g01-b2-trace.test.mjs scripts/p085-d-agent-api.test.mjs scripts/p085-d-runtime.test.mjs scripts/p085-d-provider.test.mjs scripts/p085-d-next-step.test.mjs scripts/p085-d-server-tools.test.mjs scripts/p085-d-server-tool-contract.test.mjs`，12 通过、0 失败、0 跳过。
- `node --experimental-strip-types scripts/g01-b2-trace-browser.mjs`，39 个浏览器验收检查点通过。
- `npm test` 全量未通过。默认本地环境记录为 541 通过、23 失败、10 跳过。19 项在已有共享测试库迁移时报 `relation "production_batches" already exists`，另 4 项需要独立的 D03 升级基线 checkout。一次性随机端口数据库可复验 Trace 与相关 Agent 单测，部分全量套件硬编码 `54330/forge_ai_test` 和对应存储 fixture。全量复验状态为 **Blocked**，需准备独立默认规格测试库、D03 历史 worktree 与相应存储 fixture。

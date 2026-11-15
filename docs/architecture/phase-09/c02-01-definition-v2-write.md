# P09-C02-00/01｜Canvas Binding Smoke 与 Definition v2 写入

日期：2026-11-12。范围严格限于 C02-00/01；未实现连接线 UI。

## 实现

- Canvas Workflow Binding 固定 definitionId/revision/nodeId。Local 与 Server 均拒绝同一画布混用同 Definition 的 revision，以及重复呈现同一 node。
- Binding 查询核对固定历史 revision 是否可读、node 是否存在，并比较 head revision。新版本只投影 `update_available`，不会改写绑定。缺失固定 revision 显示 unavailable；node 缺失显示 node_removed。权限和跨项目资源依既有 API 策略返回 404，UI 提示资源不可访问，不把拒绝解释为 node 缺失。
- Local 与 Server Canvas 提供 Owner/Editor 绑定和解绑交互；Admin/Viewer 只读。切项目/账号时清理 Canvas 数据，请求代次丢弃迟到响应。Server Canvas 布局与对象保留。
- Local Workflow Repository/Service 支持 v2 schema 与 port endpoint；创建时重映射 nodeId、edgeId 和端点 nodeId，保留 portId / relationType。更新保留既有 ID，追加 revision。v2 由 Registry/Graph Validator 校验；重复身份、未知 manifest、非法端口、cycle 拒绝。v1 读写兼容。
- 旧 Local Workflow Studio 对 v2 只读显示边和端口；旧 Local 执行/计划入口明确拒绝 v2，防止降级成 v1 字符串端点。v1 执行不变。
- Server Service 只在明确 v2 写入时传 PostgreSQL 受控 writer 与 Registry；仍走正式 Service、项目授权、v2 validator、Repository 锁、expectedRevision 和历史 revision 表。G01 的 detail/summary 投影不变。执行快照无写入。

## 验收证据

| 检查 | 结果 |
|---|---|
| C01 专项 | 5/5，通过 |
| G01 专项 | 18/18，通过 |
| C02-01 Local | v2 创建/更新/三种 Edge/ID 映射/revision/IndexedDB 重开/v1兼容/旧执行拒绝，通过 |
| C02-01 Server HTTP + PostgreSQL | 14/14，通过；三种 Edge、Registry、端口类型、DAG cycle、权限、跨项目、并发单赢家、过期 revision、历史 revision、重启读取、G01 summary |
| C02-00 独立 Chrome | 通过：Owner/Editor 绑定解绑及刷新、Admin/Viewer 只读、固定版本异常、node 缺失、重复节点、混 revision、跨项目、Local/Server 隔离、账号迟到响应丢弃、画布内容保留 |
| 全量单测 Round 1 / 2 | 447/447、447/447；失败 0，跳过 0 |
| PostgreSQL Round 1 / 2 | 257/257、257/257；失败 0，跳过 0 |
| P09-B05 R1 Round 1 / 2 | 21/21、21/21；失败 0，跳过 0 |
| P09-B05 R2 Round 1 / 2 | 24/24、24/24；失败 0，跳过 0 |
| P09-B05 R3 Round 1 / 2 | 29/29、29/29；失败 0，跳过 0 |
| P09-B05 R4 Round 1 / 2 | 1/1、1/1；失败 0，跳过 0 |
| Typecheck / Lint / Build / diff check | 均通过 |

新增专项入口为 `npm run test:p09-c02-01`、`npm run test:browser:p09-c02-00`。完整日志保存在 `/tmp/c02-*`。

第二轮曾发现 Restart 专项在同一 HTTP server 对象上 close/listen 导致 ECONNRESET；移除脆弱 listener 重绑步骤后，全量两轮均通过，restart-read 仍检查持久 Repository 内容和历史 revision。

## 未覆盖与风险

- Local v2 节点执行尚未开放；当前明确拒绝进入 v1 executor，不调用模型。
- C02-02 连接线、C02-03/04 视觉编辑和实时 Studio 同步未开始。

没有调用真实模型或 TokenBox，没有修改 Approved ADR、历史 execution snapshot 或已有历史 Definition；没有提交或合并代码。C02-00/01 可以提交阶段验收，C02-02 仍需单独实施。

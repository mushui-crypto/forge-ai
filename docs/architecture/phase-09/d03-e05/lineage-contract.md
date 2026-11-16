# Proposal、Draft 与正式 Revision 来源

人工 Apply 的成功收据新增版本化 `lineage`，由原收据 UUID 充当不可变 Decision ID。包含 Proposal/Plan、来源版本、操作者和时间、Applied Draft Version、采纳前后 Draft 指纹以及受影响任务的 before/after。新增任务同时保留原 alias 与正式 Task ID，依赖记录已映射后的 ID。复用既有事务，拒绝操作没有采纳来源。

用户显式发布时持有 Plan 行锁，读取本计划当前 Draft Version 以前的已应用来源。正式 Revision 在同一事务写入任务快照与 `lineage`，包含发布人、时间、所发布 Draft Version、Proposal/Decision 关联、按任务比较的结论、无法复原映射的旧建议 ID 和未映射的最终任务 ID。不会修改历史 Proposal 或旧 Revision。

| 标记 | 含义 |
|---|---|
| retained | 最终任务与采纳后的快照一致 |
| changed | 最终任务存在，但与采纳快照不同；来源可能混合 |
| removed | 采纳后存在的任务未进入此版本 |
| removal-retained | 此版本仍保留建议中的移除 |
| superseded | 后续已采纳建议处理了同一任务 |
| 未关联 | 没有可验证的建议关联，不推断作者或 AI 比例 |

内容比较以任务快照为依据。系统不会推断两次快照之间已经被撤销的编辑，也不提供逐字段人工身份。用于查证的原始建议、决定和最终任务分别保留。

owner/editor 可通过 `GET …/production-plans/{id}/draft/lineage` 读取未发布的采纳证据，通过 `GET …/production-plans/{id}/revisions/{revision}/lineage` 读取冻结来源。Viewer、跨项目或撤权请求得不到内容。Revision 页提供只读比较和跳回建议入口。

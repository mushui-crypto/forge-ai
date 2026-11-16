# PR-B2｜证据索引

- [结构化场景与数据指纹](case-index.jsonl)含 preflight、HTTP/Worker 关联、内核事件时序、数据库和对象哈希及故障分类。
- [窗口样本与 journal（gzip JSONL）](windows-and-journal.jsonl.gz)保留全部校准与 OOM 样本、正式 journal、失败尝试锚点、长时探针统计及任何失败样本。
- [原始日志哈希](manifest.json)涵盖原始 TAP / journal 日志、完整结构化归档与随 PR 提交的压缩归档。完整日志与 `events-complete.jsonl.gz` 保存在本机权限为 0700 的 `/Users/dq/Desktop/forge-p002b-b2-evidence`。原始样本未携带认证头或数据内容。
- 结构化归档还原 Node TAP 对 stdout 块边界的分行，并按 `trial` 与场景标识区分各次测试。每次试验包括独立临时项目、数据库和桶；项目快照只在同一次试验内比较。

解包查询示例

```sh
gzip -dc windows-and-journal.jsonl.gz | jq -c 'select(.event == "window.result")'
```

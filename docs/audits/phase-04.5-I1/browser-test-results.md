# I1 真实 Chrome 验收

命令 npm run test:browser:i1；独立临时 Profile，真实浏览器 IndexedDB 和 Web Locks。结束清理测试 Profile，不操作用户数据库。Mock Runtime 显式标识；故障为测试注入。

| 矩阵 | 结果 | 证据 |
|---|---|---|
| A 简单创作 | PASS | 两项目各 Project→Agent 独立 Task→Run→Asset→Canvas→独立审核 Run→审批版本→original/ZIP |
| B 复杂创作 | PASS | 两项目各三个依赖节点、显式推进、等待审核、批准版本及 ZIP |
| C 审核与重试 | PASS | 两项目三种决策；修改追加节点尝试；失败新建 Run/Execution 保留旧历史 |
| D 刷新/重复恢复 | PASS | 审核中断刷新恢复，原根重放两次不增加版本/动作 |
| E 双标签竞争 | PASS | 同 key 同 ID；revision 单写者；真实锁超时 |
| F 数据故障 | PASS | IDB AbortError、Quota、素材损坏/缺失、Guard 失效和恢复 |
| G 审核跨域恢复 | PASS | Review 页刷新恢复，approved / AssetVersion / Action 一致 |
| H 导出与下载 | PASS | 原根刷新恢复、ZIP 内容摘要验证、实际下载非空 |
| I 来源历史 | PASS | 删除 Canvas 源保留历史；故障矩阵另验删除 Asset 后历史导出 |
| J 全域项目隔离 | PASS | 两项目双向六类业务资源查询拒绝，数据 IDs 贯穿正式关系 |
| K UI/UX | PASS | 同一项目实际访问审核/Agent/资产/Workflow/Export，审核等待与决策、恢复、版本、下载；390px 无溢出、Tab 焦点可见。其余执行/失败 UI 由本轮专项回归补充 |
| L 旧路径 | PASS | Storage 监视 0 次旧业务 Key 访问；代码扫描保留阶段外展示/历史工具 |

## 实际证据与层次

e2e-final-evidence.json 含正式 ID、摘要、两项目链路及故障结果。深层跨域断言通过 Chrome 页面内 Facade 执行；UI 另验证实际页面操作与状态。不是模拟 IndexedDB 单测，也不声称每个深层断言都是鼠标操作。

截图：i1-awaiting-review.png、i1-review-recovered.png、i1-creative.png、i1-assets.png、i1-workflow.png、i1-export.png、i1-narrow-export.png。

重新运行 D1/E1/F1/G1/H1 和 Canvas→Agent 专项真实 Chrome，均 PASS。初次不稳定原因、修复与重跑见 regression-report.md。

最终复跑：2026-11-09 顺序执行 `npm run test:browser:i1` 与 `npm run test:browser`，两者 PASS。I1 显示两项目简单/复杂链路、决策分支、不可变版本、固定导出快照及跨域隔离通过；基础 Agent/Canvas 脚本显示生命周期、刷新恢复、幂等与项目隔离通过。

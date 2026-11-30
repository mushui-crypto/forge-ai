# ADR Item51：多图候选与已知 Provider 事实同事务保存

2026-11-30校准：PR119已合并为fc7bc02be9141159220e432dff9d6952d4d8902f；不再是待实施候选。精确merge CI run46286694194因付款/额度未启动，不记为通过，也不重跑。以下保留原实施合同与当时验证范围，不等同本批新验证或生产发布。

基线 main 1416a401；范围是 ServerAgentRunner 的 canvas_object.generate_image 多图路径，不是新的用量账本或结算规则。

## 风险与现有消费者

Provider 返回第一张图片，saveCanvasImage 与 tool Invocation 的候选已提交；随后第二张503或租约过期时，image.generate仍由旧pending对象覆盖/恢复为outcome_unknown，第一张requestId和usage只留在控制台。取消/暂停已使用output.requestIds及usageByRequest保留部分事实，Conversation候选读取和恢复继续以原tool Invocation/candidate/material为准；Trace的顶层usage仍不能当完整费用。

## 决定

在现有串行publication事务中，同时UPSERT同一个model Invocation的pending输出，沿用requestIds/usageByRequest格式。候选和已知事实一起提交；后续失败终态保存该已提交列表，替换旧的无output终态覆盖。没有新表、迁移、旧数据清理、helper或第二份持久账本；既有成功聚合、控制终态和unknown恢复owner不变，旧lease仍不能写。不会重建已丢的历史usage，也不会由部分usage推算完整费用、退款或重放许可。

## 验证

新增scripts/agent-multi-image-recovery.test.mjs：真实PG/HTTP/Runner/TokenBoxAdapter，注入fake HTTP图片响应及内存对象存储；真实模型请求为零。正向4次、首张后cancel 1次、首张提交后lease过期1次、第二次503共2次、pause/resume合计4次；首张candidate/material固定，resume补剩余slot且无重复material，旧lease heartbeat/finish写拒绝，unknown不重放。同一Invocation UPSERT，不累加receipt行；非Production会话不触发batch budget收据，不能外推生产批次幂等验收。

原main新断言失败于expire/unavailable缺失output；修复后精准测试通过，原失败日志保留在私有阶段报告目录。完整检查与PR状态见交付报告，不把本地通过记成Actions或部署通过。内存对象存储不证明真实S3持久性；本次只保护PG已提交事实，Provider返回但尚未提交候选的崩溃窗口仍是unknown。

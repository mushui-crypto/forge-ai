# 旧回复归属与 GameResearch Reader 进程合同

基线为重新 fetch 的 origin/main 13d1d2b，PR131 的两项已审提交仍在独立分支。本批修改 bridge 与测试，等待独立复审。

## 反向歧义的可达性

从 migration 039 引入 message_id 的提交 b62f0c6 回溯，ce197b5 已有旧 marker 插入，afb64a7 增加项目上下文回复分支。在 b62f0c6 的父版本运行 `git grep -n appendReply b62f0c6^ -- server/src` 可定位四处生产调用。runner 处理一个 job，决策的无变化回复、提议回复、普通回复三支互斥，各写当前 job.task_run_id。工具完成总结在独立 withTransaction 中也只写当前 job。repository 按项目、会话、run 匹配，marker INSERT 成功才追加一条 assistant 消息。022 以 task_run_id 作为 marker 主键。重试同 run 命中 ON CONFLICT，不产生另一 marker。两个并发 job 的写入各在自己的事务。041 放宽的是多个 run 关联同一个用户 prompt，并未令这些 run 的 assistant 回复在同事务发布。

当前 ConversationRepository.detail 的 messageProjection 要求同项目、会话、marker 与消息 xmin 相同、消息晚于该 prompt、marker 无显式 message_id、有 preview，最后要求两个方向的候选数均为一。039 的唯一索引仅约束非空 message_id；schema 允许手工一次事务写多个空关联 marker。现有旧业务写入路径没有找到两次不同 run 共用一次回复写事务的入口。删除 candidate_runs 条件对上述正常事务没有已证收益，但会失去对非典型历史数据的歧义保护。保留该条件，不用人为拼装 SQL 声称复现历史业务行为。该结论限于核读的仓库写入路径，不断言 xmin 永久唯一；若出现批量导入/恢复、历史重写或真实歧义样本，应以对应数据来源和版本建立隔离 PG 回归。本批没有运行新 PG 实验。PR131 的执行结果在其独立报告中。

## Reader 进程边界

Runner 按 actor 决定知识调用，KnowledgeAdapter 构造时决定 local/SSH 和 host，每次启动桥时从当前环境复制三个 root 配置。Python 桥分别解析 GameResearch、Vault、批准的 Obsidian 子目录。SSH 客户端的本地环境传递不等于远端 sshd 会接收这些变量，本次测试只用受控 adapter 和临时本地目录。状态请求经 source_status/count_gameresearch 调 reader list，搜索、相关或读取经 run_gameresearch 调同一 reader。两处以前各自拥有固定解释器、cwd、四项子进程环境、超时、退出码与 JSON 解码。

采用一个进程调用函数，删除两份启动/失败/解码实现，只保留一处 subprocess.run。原调用方保留 reader 存在性与路径检查的先后顺序，以及状态的全量计数和查询的文档投影。合法 JSON null 对状态表示不可用，对查询表示空结果，两者的结果映射由各调用方负责。另一方案是让状态执行普通搜索并计数，这会把查询结果页上限转嫁给全库计数，且破坏两类返回形状。删除共享进程调用函数则两个调用方须再分别管理环境隔离、超时和解析，因此此处有独立维护收益。

迁移前后分别运行 `node --experimental-strip-types --test scripts/g03-b-knowledge.test.mjs scripts/g03-c-knowledge-bridge.test.mjs`，两次均为15 pass、0 fail、0 skip。临时 reader 检查 cwd 与 root 一致、父进程哨兵变量不会继承；新增测试分别验证非零退出、非法 JSON、合法 null。脚本与测试没有更改协议字段、历史数据或安装路径。未使用私人资料、远程主机或生产 Reader。

本批冻结于已验证的两个启动调用方完成迁移。下一批仍有跨 API 字段映射、跨标签页缓存、storage/migration 关联日志、UI 和传递依赖待调查；本批没有据此裁决这些领域。部署到远端固定桥路径的安装操作另属运维范围。

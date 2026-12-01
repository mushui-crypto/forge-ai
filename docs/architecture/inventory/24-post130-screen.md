# Post130 离线筛查与停止记录

2026-12-01；协调者批准基于 `13d1d2bdaa0ee32c9dacf27a57217866aa9e8354` 离线调查，该提交包含 `399bef7`。fetch 被既有 `127.0.0.1:7890` 代理拒绝连接阻断，不声称最新远端 main。隔离工作区 `/Users/dq/orca/workspaces/FORGE AI/post130-offline-governance`，分支 `governance/post130-offline`。原工作区未知归属的 package-lock.json 修改保留，未暂存。

核读 AGENTS、架构 README、inventory README/17/22/23 及下列实际源码。本批是筛查和验证交付，没有完成运行期迁移，也未证明高价值候选已经收敛。

## ADR 补充：两个候选的两方案与删除检验

会话 preview（P2-1/P1-3，继续开放）：`runner.ts` 流式回复调用 `saveReplyPreview`，恢复分支保留 prefix，最终回复调用 `appendReply`，成功路径调用 `discardReplyPreview`；`director.ts` 也保存 checkpoint。`ConversationRepository.detail` 在同一 SQL snapshot 组合消息、reply marker、进度；`messageProjection` 用事务身份与双向唯一计数兼容旧无 message_id 的 marker；`progressProjection` 排除已有 reply marker 的 preview。需求分别是实时进度、失败部分内容、恢复和历史 runId 归属。

方案 A 删除 preview 并把每个流片段写入最终消息，会把单调长度更新、未完成回复可见性、marker 与历史关联复杂度转嫁消息表和 UI，涉及历史数据及产品语义，否决直接实施。方案 B 保留写 owner，先建立 mixed-version、短长片段、失败 prefix、完成后隐藏进度的 PG 行为基线，再找可完整删除的重复查询；采用继续调查，尚未执行这些基线，不把局部源码核读当成迁移批准。

orphan marker 告警（P1-5，本切口停止）：`runner.ts` 多图逐 candidate 提交后与单图/assetSkill 最终输出提交后均调用 `markGeneratedCommitted`，失败输出相同 event/projectId/taskRunId。方案 A 提取告警 helper 仅删除两个 JSON 表达式，时序、循环和 catch 仍保留；并入 ADR-023 serializer 会扩大固定两字段合同。方案 B 提取完整 marker 操作需要重新定义单次/批次失败边界，可能改变后续 materialIds 是否继续处理。没有行为基线证明收益，当前不新增抽象；日志全关联链仍开放。

## 全域尚未调查范围

|领域|保留的未调查范围或停止依据|
|---|---|
|UI|全页键盘/窄屏、认证 Input；不重复已否决 Button 替换，本轮无 UI 改动|
|领域/API|全部字段映射、Production 跨域写入未普查|
|状态所有权|上述会话链仅定向核读，全部恢复消费者未覆盖|
|缓存|跨 tab、会话切换、签名过期完整链未复测|
|配置|沿用 Item55 生命周期区别；知识 host/root 与其他 flag 未建矩阵|
|错误重试/日志|unknown 不重放；storage/migration 关联链未全查|
|权限|逐任务撤权合同保留；未批准全审计政策不自行实施|
|模块边界|Item29 直接边守卫不等于 computed/执行字符串/传递数据流证明|
|基础设施|PG/S3 拆分待部署决策，不开展迁移|
|工具链/技术栈|未审计 bundle 或运行 Linux；不引入新框架/依赖|
|规范偏离|品牌 token 与全部组件一致性未复核，不声称全库合规|

## 验证与冻结

仓库使用已提交 package-lock.json 与 npm ci（CI Node22）；package.json 未声明 engines/packageManager，也无 .nvmrc/.node-version。本机 Node24.18.0/npm11.16.0。首次定向测试加载 typescript 失败，exit1，未执行断言；随后 `npm ci --offline --ignore-scripts` 使用本机缓存成功安装403包，锁文件无变更。该命令的缓存 audit 输出不能替代实时安全审计。

复跑 `node --test scripts/worker-error-contract.test.mjs`：exit0，8 pass/0 fail/0 skip，实际执行固定 stderr 字节、隐私、唯一 owner 以及六条装配路径的断言。未运行 PG 整套、typecheck/lint/build、浏览器、Linux 或 Actions；没有推送或打开 PR。

本轮调查预算结束，冻结为文档交付，未选出可安全完整迁移的批次。下一批优先会话恢复/历史关联 PG 基线，其次知识桥 host/root 和 API 字段映射；未调查不等于无价值。推送/集成前须重新核对远端 main，由协调对话安排独立复审。

# PR-B2｜数据完整性

使用合成项目按表和项目作用域排序后计算 SHA-256。覆盖 Workflow Execution（含 NodeRun）、Attempt、TaskRun、Output slot、Output Operation、Material、Asset、Specification、AssetVersion、版本绑定、Material 引用、Receipt 和 Invocation。快照在提交完成后建立，测试期间业务 Run 的合法状态仍为完成；单独的请求审计允许追加，未纳入领域副本的等值比较。任何尚在进行中的任务都不能用这套基线直接推断不可变化。

成功恢复的两个请求各新增一个 Asset、Specification、AssetVersion、版本 Material 快照、Material 引用和 Receipt。其它项目表的行与原记录一致。失败请求、操作监控隔离及 API 重启后重放没有新增业务写入。重放前后 broker 派发数 11，跨项目提交返回 404。原版本数据库拒绝原地更新，恢复后新固定版本均通过授权读取并关联原 Material。

主矩阵基线含 1 个固定版本、2 条项目命令收据（含初始化）和 14 个 RustFS 对象；恢复并重放后分别为 3、4、14，模型 Invocation 仍为 0。RustFS 枚举记录各对象 Key、Content Length 和重新读取内容后的 SHA-256。故障、恢复及重放前后桶清单和内容不变，已提交版本只引用可读取的正确原对象。无新的孤立对象。所有 Provider 调用为 0；测试无实际积分或费用交易。合成授权、业务记录和各表的 SHA-256 见[证据索引](evidence/README.md)。

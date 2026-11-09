# Export 幂等与恢复

命令作用域为项目 + Service + operationName + idempotencyKey。来源去重和稳定排序；同 key 同 payload 复用原 Export ID，不同格式/参数报 IDEMPOTENCY_CONFLICT。generate 的原 revision 随根日志保留；重放先查收据，不因后续 revision 变化错误拒绝。

自动化：重复创建、重复生成、提交后重开数据库恢复、生成前中断失败记录及原根恢复、锁不可用不写记录/日志均通过。来源快照改写拒绝；不能用新 key 绕过 ready 不可变文件规则。

事务内错误回滚；跨事务按收据向前恢复，不声称跨 Repository 原子。

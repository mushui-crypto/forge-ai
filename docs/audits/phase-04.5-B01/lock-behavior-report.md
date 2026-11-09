# Web Locks 行为报告

## 实际行为

项目锁名为 `forge:p045:project:<encodeURIComponent(projectId)>`，全局目录锁为 `forge:p045:directory`。只有浏览器提供 Web Locks、不是只读且成功取得锁时回调才执行；没有 Web Locks 或明确只读时返回 READ_ONLY；请求失败返回 LOCK_UNAVAILABLE，等待超时通过 AbortController 取消并返回 LOCK_TIMEOUT。锁由浏览器持有和释放，没有 localStorage 兜底。

每次锁回调收到不可伪造的显式上下文。传入同一上下文重入同锁时复用，不提交重复请求；跨锁只允许全局目录 → 单个项目，阻止项目 → 全局或项目 → 另一项目的嵌套顺序。未传上下文的并发调用按浏览器正常排队，不会错误共享租约。锁超时不会运行回调，因而基础设施不会替调用方创建幂等记录。

Guard 检查环境、只读状态、上下文真实性、所有继承租约是否活跃及目标 scope。缺少/失效上下文返回 LOCK_LOST，错误项目返回 PROJECT_MISMATCH。收到浏览器的抢占或 request 释放失败信号后撤销本管理器上下文；如果调用指定 operationId，返回 RECOVERY_REQUIRED 和 recoveryId，否则返回 LOCK_LOST。回调异常转换为类型化错误；指定 operationId 的中断保守返回 RECOVERY_REQUIRED，不宣称既有提交已回滚。

## 实际验证与限制

隔离 Chrome 的真实双标签测试通过：同项目竞争和超时、不同项目和全局锁独立、重入、释放、刷新导致释放以及原生 `steal` 抢占。浏览器的无支持、请求失败和释放异常通过模拟测试；不是在真实浏览器中伪造这些故障。

Web Locks 无法强制终止已经运行的 JavaScript 或阻止未调用 Guard 的旧客户端写入；跨标签强制抢占与当前标签收到通知之间也不能视为同步隔离。本管理器不主动使用 `steal`，未来参与者不得依赖强制抢占作为正常写入方式。未来 Repository 必须在每个实际写入前检查 Guard，并在可能发生部分提交的命令提供 operationId；不得把先前一次检查视为长期授权。持锁页刷新只验证锁被释放，不代表持久化 journal 或业务恢复已经实现。调用者在拿锁前不得写业务数据或创建幂等记录；旧路径不受本基础设施约束。

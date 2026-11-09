# Persistent Id Registry

candidate 只生成安全 UUID v4，不写数据库；material 是 UUID 原文，其余为 `<namespace>-<uuid>`。allocate 在项目锁、短暂 ID 注册表锁和 IndexedDB 原子事务内保留；idKey 在 namespace 内全局唯一，allocationKey 按 scope、namespace 和调用方提供的稳定分配角色键唯一。成功后返回已提交 ID；碰撞返回 ID_COLLISION。同 key、actor、hash 重试返回原 ID，候选改变不生成第二条；actor 或 hash 冲突返回 IDEMPOTENCY_CONFLICT。预留 ID 不因后续业务失败而复用。

全局新项目分配必须持全局目录锁和实际目标项目锁。重试先查询已分配结果、锁原目标项目，不误锁新候选。mapLegacy 保存旧 ID 原类型和值和 rawSnapshotRef；映射和 ID 保留同事务提交，冲突不覆盖。全局项目历史映射需提供同一 LockManager，先确定目标、获得目标项目锁，再取注册表锁；缺少时拒绝。各项目内部按项目锁→注册表锁。

自动测试覆盖碰撞、不同 actor/参数的幂等冲突、映射重放/冲突、锁顺序、损坏记录和回读；真实 Chrome 两标签并发分配和刷新查询通过。rawSnapshotRef 的备份真实性仍由未来迁移服务校验；B02 没有运行用户数据迁移。

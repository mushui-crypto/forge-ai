# Export Journal 与恢复

根 Journal 先于文件副作用持久化。create/generate 的 scope/actor/input/key/hash 固定；子状态步骤使用可重放 ID，文件 ID 由原根稳定分配。文件 Blob、metadata、ready、收据在单一事务提交；Journal 完成在后续步骤。

文件提交前错误不留悬空 ready 引用；Quota 中断整体回滚并记录可重试 failure。文件提交后中断先查询权威收据，恢复不重复创建文件。已损坏素材或失效来源保留诊断，不标记成功。Guard 失效禁止后续写入，原根保留。

Export 页面加载按项目分页恢复 open create/generate 根操作；刷新与恢复入口复用原操作，不新建请求。失败独立记录不阻断其他操作；页面显示诊断。

自动化覆盖根提交后、生成前、Quota 事务中途、文件提交后重开恢复；真实 Chrome 覆盖生成前注入→刷新自动恢复、Quota、素材缺失/损坏、Guard 失效恢复、两标签幂等/revision/锁超时。注入均为测试控制，不伪装自然磁盘故障。

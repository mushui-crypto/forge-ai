# IndexedDB Schema 与升级

数据库名 `forge-p045-infrastructure`，当前版本 2，同源单库。仅 `initialize` 可显式创建；创建及升级要求全局目录锁，现有库可只读打开。不存在时普通打开中止创建并提示可能未初始化或已被清除；只读打开也不初始化。连接收到 versionchange 自动关闭；blocked、VersionError、非法结构或未知版本返回错误，不降级 localStorage。

| Object Store | 主键 / 索引 | 内容 |
|---|---|---|
| id_registry | idKey=[namespace,id] 编码；allocationKey 唯一索引 | 已保留 ID、scope、命令键、actor、payloadHash |
| legacy_id_mappings | legacyKey；mappingCommandKey 和 targetKey 唯一索引 | 原类型和值、原始快照引用、映射目标与幂等信息 |
| materials | materialId | 项目及原始 Blob |
| material_metadata | materialId | 冻结字段、摘要和 temporary/pinned 状态 |
| material_pin_receipts | receiptKey=[projectId,operationId,materialId]；materialId 非唯一索引 | 不可变 PinReceipt 和清理保护查询 |
| command_receipts | commandKey=[projectId,MaterialStorage,operation,key] | 保存/固定/清理的 payloadHash 与原结果 |
| operation_journal | operationKey | 为冻结契约预留；B02 不实现 journal Repository |

数组键以 JSON 字符串编码，避免 IndexedDB 无法索引 null 或名称分隔符碰撞。版本 1 是本基础设施定义的六 store 基线；仅在结构及唯一索引匹配时升级为 v2，新增 pin 的 materialId 索引和 operation_journal。未知版本/损坏 schema 拒绝写入。fake-indexeddb 测试证明已知 v1→v2 保留记录；真实 Chrome 测试验证升级被旧连接阻塞且阻塞请求随后解锁不会擅自升级。旧业务 localStorage 不参与该升级。

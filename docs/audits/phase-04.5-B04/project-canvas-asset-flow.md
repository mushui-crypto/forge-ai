# Project → Canvas → Asset 流程

## 实现顺序

1. `ProjectService.create` 持全局目录锁并取得目标项目锁，检查/分配 Project ID，准备 global Journal；Project 聚合与目录分别提交权威收据，之后 Journal 才完成。两个提交不是跨事务原子操作；缺一时按 Journal 与收据恢复。
2. CanvasService 在项目锁内建立 Project-scoped CanvasDocument。对象 ID 稳定且保存 Project ID、Document ID、revision 和结构化来源。`apply`/`saveObject`/`deleteObject` 使用文档 revision 和 Journal；删除对象不会级联删除资产。
3. `attachAsset` 验证 Asset、Version 和项目归属，并保存对象引用。`resolveMaterialReferences` 返回由 MaterialStorage 读取的 Blob；永久记录保存稳定 `forge-material:///...` URI，不保存临时 blob URL。
4. AssetService 在资产聚合内写 Asset、Specification、初始 Version 和 AssetOperationReceipt。素材字节/元数据先经 MaterialStorage 核验和 pin；普通 Specification 修改只增加规范 revision，不创建 AssetVersion。
5. `appendVersion` 固定当时的 Specification Snapshot 和实际素材元数据；`restore` 追加新版本，并保留所恢复版本的规范快照。历史 Version 不变，`selectCurrent` 只改变 Asset 的当前指针。

## E2E 证据

fake-indexeddb 与独立 Chrome 均使用隔离 SoulPact 项目执行 Project → CanvasObject → Agent TaskRun → Asset。Chrome 进一步创建 V1、V2，恢复 V1 得到 V3，并通过后续审核输出得到 V4。刷新后素材仍可读取，Asset Version 具有连续父子关系、恢复来源和 TaskRun 来源；当前指针指向 V4。

自动化还验证：规范编辑没有产生新 Version；版本恢复不会覆写旧版；相同命令返回相同结果；revision 冲突被拒绝；同项目两标签相同 Canvas 幂等键只创建一个文档。

详细测试命令、断言边界见 [端到端测试结果](./end-to-end-test-results.md) 和 [真实浏览器结果](./browser-test-results.md)。

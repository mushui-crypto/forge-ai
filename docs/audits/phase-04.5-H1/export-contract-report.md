# H1 最小 ADR 修订提案

状态：Approved（2026-11-09），已同步冻结 08–12；不代表业务实施完成。

## 建议批准的业务边界

1. H1 交付原始素材文件和 ZIP 素材包，不做引擎构建或格式转换。单个指定版本可下载原文件；一个或多个指定版本可生成 ZIP，包含素材和 manifest.json。
2. 允许导出当前项目中未移入垃圾箱的任意正式 AssetVersion；审批状态在 manifest 中明确呈现，不自动当作发布许可，也不使用旧 checked。该规则已批准。
3. 请求固定版本，后续当前版本切换不改变导出内容。历史记录保存来源快照；文件生成成功后来源永久删除不影响已有导出文件。未完成导出保护相关素材；尚未生成文件且来源已失效时拒绝新读取，保留可诊断失败记录。
4. 文件保存在当前同源 IndexedDB。下载触发不保证浏览器落盘成功。历史不自动过期；H1 不增加导出历史删除或自动清理功能。配额不足保留原数据并允许重试。

## 最小实体（最终正式定义以 09–12 为准）

```ts
type ExportRequest = Readonly<{
  projectId: string;
  actorId: string;
  idempotencyKey: string;
  format: 'original' | 'zip';
  sources: readonly Readonly<{assetId: string;assetVersionId: string}>[];
}>;
type ExportStatus = 'prepared' | 'generating' | 'ready' | 'failed';
type ExportFileMetadata = Readonly<{
  id: string; projectId: string; fileName: string;
  mediaType: string; sizeBytes: number; sha256: string; createdAt: string;
}>;
```

ExportRecord 保存 id、projectId、revision、actorId、idempotencyKey、payloadHash、format、status、深只读 sourceSnapshot、file（就绪前 null）、failure（code/message/retryable/operationId 或 null）、createdAt、updatedAt。sourceSnapshot 持有所选 Asset / AssetVersion / 规格快照、MaterialRef、原文件名/MIME/字节大小/摘要、任务和工作流来源；不得保存临时 Object URL。

使用既有 CommandReceipt 和根 Operation Journal，不新增第二套命令收据规则。统一 IdGenerator 为 export / export_file 分配正式 ID；需要相应扩展 namespace 白名单和 Journal repository target。

## Service / Repository

- ExportService：create(request)、list(projectId,cursor)、get(projectId,exportId)、generate(projectId,exportId,幂等命令)、getFile(projectId,exportId)、recoverOperation(projectId,operationId)。返回既有 AsyncResult / ContractError；命令使用既有 Commit 语义。
- ExportRepository：项目作用域查询、revision 校验、记录与文件原子提交、CommandReceipt 查询；唯一键保证项目/操作的幂等性。
- Facade 仅暴露这些正式能力，UI 不读取 Repository 或 IndexedDB。
- 下载由 UI 调用 getFile 后创建临时 URL 并释放；UI 只显示“已触发下载，保存结果由浏览器管理”或明确触发错误。下载尝试反馈不伪装 ExportStatus 的文件生成状态。

## 文件和冲突规则

- original 限一个来源，保留字节和 MIME；未知文件名使用 material ID 加已知 MIME 扩展名，未知 MIME 使用 application/octet-stream。安全文件名只移除路径和控制字符；manifest 保留 originalFileName（可 null）及实际输出名称。
- ZIP 内每份素材使用稳定 material ID 派生的独立路径，各版本在 manifest 中映射至该路径，同名文件不覆盖；manifest 映射项目、资产、版本、来源、素材、原名称、输出路径、MIME、大小和 SHA-256。
- 共享 Material 在包中按正式 material ID 复用一份字节，manifest 保留所有版本到该文件的映射。导出不修改素材、不创建 AssetVersion。
- 同幂等键同规范化 payload 返回原 ExportRecord；同 key 不同 payload 返回 IDEMPOTENCY_CONFLICT。来源去重并稳定排序后计算 hash；相同范围新 key 允许创建新的导出记录。

## 持久化与恢复

建议在同一数据库增量升级 v3 → v4，新增 export_records 和 export_files，后者保存 Blob 与文件元数据。旧 store、旧用户数据和 localStorage 不迁移、不删除。未知版本禁止写入，升级阻塞提示关闭旧连接。升级事务失败完整回滚；不得直接降级新数据库到旧应用。

流程：持项目 Web Lock、Guard → 校验正式来源与摘要 → 持久化根 Journal / 深只读快照 → 受控生成文件 → 同一事务提交 ExportRecord、文件 Blob、元数据和权威收据 → 完成根 Journal。根日志必须先于文件副作用；所有实际写入前重验 Guard。文件构建不宣称与其他 Repository 跨事务原子。

每次生成前使用固定快照和原 material IDs，增量读取素材，不一次性无界加载全部 Blob。生成中刷新由 RecoveryService 重放原 operationId。已提交文件以权威收据确认并验证摘要；只补 Journal，不重复生成。素材损坏、读取失败、配额不足、锁失效保留诊断。素材全局引用检查器增加未完成导出引用，以同一项目锁防止检查与删除竞争。

ZIP 建议使用无压缩标准 ZIP，保留原始素材字节；实现前核定 ZIP 大小/条数边界，超过支持上限明确拒绝，禁止截断。通过独立 ZIP 读取器验证 CRC、文件名、manifest 与 SHA-256，不用生成器本身证明格式正确。

## 批准后验收

自动化覆盖固定版本、内容摘要、MIME、文件名冲突、共享素材、幂等和参数冲突、项目隔离、所有实际事务故障点、刷新恢复、已删除历史来源、配额和锁失效。真实 Chrome 独立 Profile 覆盖用户 A–P；下载文件通过 Chrome 下载事件/实际字节验证，仍不据此宣称所有用户浏览器的落盘都可观测。

已同步 08–12；不新增重复 ADR 编号。实现与测试进度见 EXECUTION-STATE.md。

# Export 来源完整性

新请求校验当前 Asset 存在、未在垃圾箱、指定 AssetVersion 属于同项目 Asset。快照固定版本/规格/素材元信息/来源/审核；普通更新禁止改写。新导出不以历史快照绕过存在性验证。

原素材读取由 MaterialStorage 完成摘要验证；生成再与捕获摘要比较。ZIP manifest 保存项目、Asset/Version、原名称/MIME/大小/摘要、来源和审核快照。审核状态只记录，不改变 ApprovalAction 或 AssetVersion。

共享 Material ID 只打包一份字节，不同 ID 的同名文件使用不同路径。未完成导出加入可信引用检查；ready 文件独立保存，来源永久删除后历史快照与文件仍可读取。故障不能重建已删除 Asset。

真实 Chrome 验证指定 V1、同名文件、多资产共享、所有 entry 摘要与字节、来源删除后读取；独立 Python 验证 ZIP CRC。

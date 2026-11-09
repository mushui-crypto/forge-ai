# I1 Export 完整性

两项目的独立审核版本分别生成原素材文件和 ZIP；复杂链路批准输出分别生成最终 ZIP。记录版本 ID、file ID、字节大小和 SHA-256 保存在 e2e-final-evidence.json。

I1 Chrome 直接解析实际 ZIP STORE local headers、manifest 和素材 entry；逐项对比项目、版本、路径、字节长度和 SHA-256。H1 独立 Python zipfile 校验 CRC / manifest / 原字节亦在本轮回归通过。

实际 Export 页面触发下载到临时 Profile 目录，读取落地产物且非空；UI 只陈述触发下载，不把点击当成用户保存成功。快照固定版本，不随 currentVersionId 改变。重复 key 不增记录；重复生成复用原文件收据。共享素材和同名文件路径、来源永久删除后的文件读取均在 I1 Profile 的故障矩阵实际执行。

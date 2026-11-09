# H1-03 文件生成最终结果

已实现原素材字节导出及无压缩标准 ZIP + manifest。ZIP 按 material ID 复用共享字节，manifest 保留版本映射和来源快照。MIME、原名称、大小与 SHA-256 来自正式素材；路径去除目录与控制字符。边界为 128 MiB、最多 999 个来源版本，不支持 ZIP64，超限明确拒绝。

11 项专项测试全部通过；独立 Python zipfile 检查 CRC / manifest / 原始字节。配额失败时文件/ready/收据同事务回滚；失败日志恢复后只出现一个文件。文件提交后日志中断按权威收据恢复。来源永久删除后历史文件可读取。

独立 Chrome 真实下载 ZIP 到临时 Profile 下载目录，验证 ZIP 签名；UI 只声称触发下载，不声称用户落盘成功。完整 H1 A–P 及异常矩阵已通过，详见 browser-test-results.md。

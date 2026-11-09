# C2-R1 恢复入口

`RecoveryProvider` 在 ProjectProvider 选择项目后异步扫描该项目 OperationRecoveryService，不阻塞 ProjectGate 或应用渲染。项目切换会取消旧项目扫描并检查新项目；在项目锁内按原 operationId 重放。Canvas 展示恢复中、完成、失败及重试；失败项显示 ID 与原因，提示检查素材和画布冲突。恢复成功后，在画布无未保存修改时重新读取。

浏览器验证：重启页面后自动恢复暂存素材，画布重新显示图片；损坏素材导致恢复失败，修复测试数据后点击“重试恢复”，原操作完成。截图见 final-browser-acceptance.md。

# 开发 Reset 工具

开发服务器访问 `/?forge-reset=1`。先点击“查看清理范围”，列出实际匹配的旧 localStorage Key；点击清理后再次确认。若预览后范围发生变化则拒绝并要求重新预览。仅允许已知精确 Key 与 `forge-canvas-v1-` / `forge-workflow-` 前缀；不调用 `localStorage.clear()`，不操作 IndexedDB/MaterialStorage，不读取或清理其他应用 Key。权限或删除异常会提示重查，局部删除不假称全部成功。

生产构建不加载工具入口，函数也检查 Vite DEV 标志。当前浏览器没有自动执行。Reset 不关闭其他仍在运行的旧页面；若旧标签仍在写入，需先关闭旧页面，避免它们重新写入旧数据。测试项目按钮通过 Service 幂等 Seed，不重置数据库。

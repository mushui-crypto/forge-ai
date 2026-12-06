# PR #176 独立复审修复

复审基线 `d86a0e1`，对应 REQUEST_CHANGES 的三个必修项。

1. 删除提示绑定本次删除历史项与画布作用域。`useUndoToast` 可接收历史身份，历史头变化后关闭旧提示，并在实际执行前再次验证；Canvas 普通对象、规划删除和 Workflow 节点删除均接入。继续编辑或使用工具栏撤销后，旧“删除 · 撤销”不会撤销其他操作。Workflow 在删除完成后绑定图快照，保留现有撤销栈。
2. 规划逆事务的失败在保留画布错误反馈后继续抛出给 Toast。Toast 等待事务结果，409 时保留错误和撤销按钮；成功后才消失。普通快捷键调用仍由画布显示错误，避免未处理的 Promise。
3. 主画风移除复用 DangerConfirmation，明确绑定不可恢复，原图、画布对象和已有资产保留。默认焦点取消，取消不发请求，失败可在弹窗内重试。

验证：

- `site-ux-history-browser.mjs` 使用真实 CanvasWorkspace 与受控 HTTP 数据，覆盖删除后其他编辑、删除后工具栏撤销，检查对象与提示状态；复用原试玩 HTTP fixture，未使用布尔变量替代画布历史。
- `modal-system-browser.mjs` 使用生产 WorkflowDefinitionEditor，覆盖节点删除提示撤销、继续编辑失效、工具栏撤销失效；原三级弹窗、输入法、焦点与项目删除回归保留。
- `pp-v12-canvas-edit-browser.mjs` 使用生产画布和独立 PostgreSQL，注入一次逆事务 HTTP 409，断言规划仍归档、Toast 错误保留；重试后恢复规划与对象并关闭提示，然后验证重做和刷新。
- `site-ux-browser.mjs` 使用生产 VisualAnchorsPopover 和 useProjectVisualAnchors，检查主画风取消零请求、409 失败可重试、第二次成功移除。
- 本地 26 项定向测试通过，Workflow/弹窗整套通过；构建与 Lint 通过。最新 CI 状态由 PR checks 提供，未执行部署或合并。

亲手使用 Orca 本地浏览器验证删除角色后创建地面副本：`heroPresent=false, objects=2, toastPresent=false`；验证主画风失败后重试：请求数 2，成功后确认弹窗关闭。规划故障态通过真实 PostgreSQL 浏览器回归实际点击“撤销”并重试验证，截图和运行日志保存在仓库外 `/tmp/forge-site-ux-20261206/`，截图以 `shot-review-` 开头。

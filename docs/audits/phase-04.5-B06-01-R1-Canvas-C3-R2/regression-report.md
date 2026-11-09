# 自动化与工程回归

- `npm test`：134 / 134 通过，0 失败、0 跳过。
- `npm run typecheck`：通过。
- `npm run lint`：通过。
- `npm run build`：通过；最大 JS chunk 490.88 kB，低于 500 kB 阈值。
- `npm run test:browser`：通过。Agent 交互、重复提交幂等、刷新恢复、项目隔离、弹窗焦点和坏数据保留均通过。
- `scripts/canvas-c3-r2.test.mjs`：9 项通过，覆盖各 Run 状态删除、多个任务、快照不可变、删除后 Asset/Task 历史、恢复不重建对象、重复版本保护、失败/取消人工保留操作、跨项目访问、素材快照防清理和 CanvasObject.references 清理。
- `scripts/canvas-c3-r2-browser.mjs`：真实 Chrome 场景 A–H 全通过。
- C1/R1、C2、C3 既有 Chrome 回归分别通过。

开发期间 `npm run test:browser` 首次暴露：来源 references 更新后第二次点击相同用户指令会创建第二个 Task。实现按原始 intent 去重后，保留原断言并重跑通过。

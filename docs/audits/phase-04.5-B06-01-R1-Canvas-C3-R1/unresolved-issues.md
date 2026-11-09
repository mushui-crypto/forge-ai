# 未解决事项与验收边界

1. `CanvasService.apply` / `deleteObject` 仍拒绝删除被 Task 来源引用的对象；因此本轮尚不能验证删除 Agent 来源对象后 Asset 保留。单独 Asset 来源而无 Task 引用的对象可删除且资产保留。此限制保留了既有依赖保护和原测试，需要明确来源历史/删除策略后处理。
2. 资产已提交但 TaskRun 尚未成功的更早中断：关联日志会保留和提示，但目前不自动完成 TaskRun。目标中的 TaskRun 已成功、Canvas 提交失败场景已验证。
3. 本轮真实 Chrome 没有注入 Web Lock 失效；锁拒绝/恢复是模拟测试，不能宣称真实浏览器已验证这一异常。
4. Asset 页面仍未接入正式 Repository，按授权留待 D1。未标记 C3 / Canvas 整体完成。

# P04.5 实施进度

状态：**未完成**。已增加 SoulPact 演示项目与项目独立画布，新增独立迁移纯函数和 Asset Repository 原型；新存储尚未接入应用，P03 规范、版本和 Canvas → Asset → Agent → Workflow 闭环尚未实现，SoulPact 端到端验收尚未执行。

主应用在有效项目数据缺少 SoulPact 时追加该演示项目；同 ID 或同名项目已存在时保留原数据。项目使用独立 ID `soulpact` 和 Stylized Dark Fantasy 上下文。新画布以本地演示图片及文本作为参考；画布已有数据优先。未更改 Asset、Task 或 Workflow 存储格式。

当前改动位于 `src/App.tsx`、`src/components/canvas/CanvasWorkspace.tsx`、`src/assets/` 与 `scripts/p045-*.mjs`。资产存储契约、旧数据兼容和回滚方案见 [implementation-proposal.md](./implementation-proposal.md)。

## 验证

- `node scripts/p045-project-browser.mjs`：通过新项目、旧数据追加、Ashfall 项目与资产保留、项目切换及独立 Canvas 保存检查；截图见 [SoulPact Canvas](./screenshots/soulpact-canvas.png)。
- `npm test`：48/48 通过（包括 13 项迁移与 Repository 测试）；上一轮 `npm run test:browser` 和 `npm run test:browser:p05` 通过。
- `npm run typecheck`、`npm run lint`、`npm run build` 通过。

上述测试不证明资产规范、版本管理或跨阶段端到端流程已实现。画布、生成和工作流使用 Mock。

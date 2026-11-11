# Unresolved Issues

## 验收阻塞/基线问题

1. **D1 Asset browser**：测试等待 `保存规范（不创建新版本）` 文案超时；同一提交在 clean main snapshot 复现。不要仅为脚本改文案或改变已演进的资产界面行为，需确认该旧浏览器脚本是否仍是当前 D1 合同。
2. **H1 Export browser**：Chrome 测试 fixture 的 IndexedDB 初始化得到 `STORAGE_UNAVAILABLE`；clean main snapshot 复现。需要查清测试浏览器环境/配额或基础设施实现，不能将其归因于本次仅新增 API 的变更。
3. **P045-B04 browser**（额外回归）：B04 流程收到 Canvas `REVISION_CONFLICT`；clean main snapshot 同样复现。
4. **Phase 02–04 historical audit**：10 通过、8 失败，涉及 Canvas 对象加载、Agent/Workflow 控件与旧页面资源；未在 clean main 重跑，不据此断言为本次回归或基线缺陷。

## 运行环境与部署前事项

- Node TypeScript 启动依赖内置 strip-types flag；本次在 Node `v22.23.0` 验证。部署运行时最低版本需由项目维护者正式固定。
- 生产环境必须配置可信 `CORS_ORIGINS`。生产域名、TLS/反向代理与公网部署未验证，本阶段未部署。
- 身份认证未实施；当前只有类型占位。当前仅 health/info API 不读写项目数据；新增任何业务 API 前必须先完成认证和权限阶段。
- `/api/ai/*` 仍是已有 P07/P08 兼容前缀；它没有迁入 `/api/v1`，避免变更 ProviderAdapter 合同。未来是否统一版本化需另行评审。
- 浏览器 API Client 当前只实现 GET；写请求、Idempotency-Key、`If-Match`、分页与认证凭据待业务/API 阶段定义。
- 新增 API body limit 不改变现有 TokenBox Gateway 的独立限制；未来汇总配置时保持二者约束清楚。
- 本轮未真实调用 TokenBox，也未验证线上 key 的授权/配额；只验证模拟 Provider 单元测试与现有 status 元数据无 key 字段。

## 决策与后续

- 确认 P08.5-A 报告后再开始 P08.5-B；本轮不自动推进。
- 决定 D1/H1/B04 clean-main 基线失败是否另起修复；不要为通过过期脚本擅自改业务流程。
- 固定生产 Node 运行时、可信 CORS 域名、部署反向代理和 API 监控要求。

# Security Report

## 已实现与验证

- Provider API key 继续只由服务端 TokenBox Gateway 读取；新 API 的 health/system 响应不包含环境值。现有 TokenBox status 仅暴露原合同中的配置布尔值/model metadata，不返回 key。
- 前端 `VITE_API_BASE_URL` 只是可公开的服务端地址，不用于任何秘密。`.env` 继续被 Git 忽略，示例文件只有空值/非敏感配置。
- CORS 精确 origin allowlist；生产环境缺少 `CORS_ORIGINS` 会拒绝启动；不允许 wildcard。预检只允许 GET/OPTIONS 与列明 headers，不启用 credentials。
- API body 默认最多 64 KiB，可配置上限 1 MiB；Node headers/request/keep-alive timeout 有上限。
- 日志只记录 requestId、method、pathname、status、duration，不写 query、body、prompt 或 key。异常客户端响应不回传错误详情；日志记录错误类型而非异常消息。
- API 设置 `no-store`、`nosniff`、`DENY` frame 与 `no-referrer` 响应头。
- Auth middleware 只有类型接口；没有伪装为已授权用户，也没有开放项目资源 API。
- TokenBox 单元测试确认状态不返回 key、上游错误正文被抑制、跨源拒绝、超时不重试；本轮未发出真实供应商请求。

## 范围与限制

这不是生产部署安全认证。登录/会话、用户与项目权限、速率限制、审计存储、TLS/反向代理设置、生产 CORS 域名、密钥轮换和 provider usage 权限仍需后续实施/确认。API-only 模式同时保留已有 `/api/ai/*` 代理以兼容 P07/P08；这些路由沿用其已验收的独立保护合同。

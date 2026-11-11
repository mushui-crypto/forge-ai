# Backend Foundation Report

## 结构

```text
server/
  index.mjs                  # 兼容启动器，转交新的 TypeScript entry
  tokenbox-gateway.mjs       # 原有 P07/P08 供应商代理，保持现有合同
  tokenbox-gateway.d.mts     # TypeScript 类型声明
  src/
    index.ts                 # 静态服务、API 与 TokenBox 组合；startup/shutdown
    app.ts                   # API composition root
    api/router.ts             # /api/v1 基础路由、CORS、响应和请求日志
    config/env.ts            # server-only 环境配置及校验
    middleware/auth.ts       # 认证接口类型占位，不执行认证
    modules/README.md        # 后续领域模块边界
    shared/api-response.ts   # 成功/错误 Envelope
```

Node `v22.23.0` 用 `--experimental-strip-types` 直接运行 TypeScript。`npm start` 保持静态站点 + API + TokenBox Gateway；`npm run start:api` 以 API-only 模式独立启动。旧 `server/index.mjs` 保留为兼容启动器（项目脚本会显式传 Node flag）。

## 服务行为

- 主机默认 `127.0.0.1`；API-only 默认端口 `8787`，完整静态服务默认端口 `4173`。`PORT` / `FORGE_API_PORT` 可配置；开发脚本仍用原 `FORGE_SERVER_PORT`。
- `NODE_ENV=production` 时必须提供明确 `CORS_ORIGINS`；不使用 `*`。开发默认只放行 localhost/127.0.0.1 的 Vite/preview 来源。
- `API_MAX_BODY_BYTES` 默认 64 KiB，最大可配置 1 MiB。对 API 非 GET 请求执行有界读取；当前没有写入业务端点。
- Node HTTP `headersTimeout=15s`、`requestTimeout=30s`、`keepAliveTimeout=5s`；SIGINT/SIGTERM 停止接收新请求、关闭 idle 连接并在 10 秒后清理剩余连接。
- 每条 `/api/v1` 请求记录 requestId、method、pathname、status、duration；不写查询字符串、请求体或供应商内容。

## TokenBox 与 P08

TokenBox 仍由既有服务端 `server/tokenbox-gateway.mjs` 读取 `.env` 中服务端变量；没有将密钥加入前端配置。既有 `/api/ai/*` 保持原格式，避免破坏 P07/P08 ProviderAdapter；新 `/api/v1/*` 使用统一 API Envelope。前端仍通过同源/Vite proxy 调用现有 Gateway，不直接请求 TokenBox Provider。

P08 Agent Runtime、IndexedDB Repository、Tool Registry 与 Mock/TokenBox 模式没有更改。身份、持久化、业务 Service、Worker 等未在本阶段实现。

## 配置

更新 `.env.example` 列出 `HOST`、`PORT`、`FORGE_API_PORT`、`CORS_ORIGINS`、`API_MAX_BODY_BYTES` 与可选公开 `VITE_API_BASE_URL`。`.env` 保持忽略文件；此轮未读取或写入凭据值。

# P08.5-A Execution State

状态：**实现完成，等待产品验收；不自动开始 P08.5-B。**

## 基线

- 检查时间：2026-11-10（Asia/Shanghai）。
- GitHub `main` / 本地 `HEAD`：`2d5a337f012e336a0315b159d7f43be9bdd52d85`，同步无领先/落后。
- P08 已纳入 main：该提交是 `Merge pull request #3 ... p08-agent-orchestration`，父提交包含 `655ac15 feat: add agent orchestration runtime`。P08 的 Agent Runtime、Tool Registry、Model Invocation 与恢复能力已存在，本轮未重复实现。
- 实施前工作区干净。实施后只保留本轮源码/测试/报告文件为修改；回归浏览器生成的审计截图已恢复到原基线。

## 完成内容

- 新增 TypeScript HTTP Server/API 基础模块，保留 `/api/ai/*` TokenBox Gateway 与静态网站服务；支持 API-only 独立启动。
- 新增 `/api/v1/health`、`/api/v1/system/info`、统一响应/错误格式、CORS allowlist、请求体大小限制、结构化请求日志、配置校验、超时边界、安全响应头和优雅关闭。
- 新增只声明、不执行认证逻辑的身份 middleware 类型接口；新增 Project、Canvas、Asset、Agent、Task、Workflow、Review、Export 模块边界文档。
- 新增前端 `src/api/client.ts`，统一 Base URL、Envelope、错误类型、超时与调用方取消；通过 Vite 代理连接 API。没有切换现有 Service Graph。
- 保留 IndexedDB、Mock Runtime、TokenBox 代理合同；未加入 PostgreSQL、Redis、Worker、身份系统或业务 API。
- 七份验收报告见本目录。

## 验收状态

- `npm test` 两次：均 **182 passed / 0 failed**。
- `npm run typecheck`、`npm run lint`、`npm run build`：通过。
- `npm run test:browser:p085-a` 与 `npm run start:api` 独立启动 smoke：通过。
- E1、F1、G1、I1 与 P045-B03 浏览器回归：通过。
- D1、H1、P045-B04 浏览器回归有失败；均已在干净 main 快照复现，详细结果见 [browser-test-results.md](browser-test-results.md)。因此不能报告所有要求的旧浏览器回归均通过。

## 约束核对

没有部署服务、连接数据库、迁移浏览器数据、调用真实 TokenBox 生成请求、修改 D1–I1 业务逻辑或开启 P08.5-B。未访问 Notion。完成后停止，等待产品验收。

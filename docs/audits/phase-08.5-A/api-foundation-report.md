# API Foundation Report

前缀：`/api/v1`。本阶段仅开放基础读取接口；未实现任何 Project/Canvas/Asset/Agent/Task/Workflow/Review/Export 业务路由。

| 方法 | 路径 | 成功响应 `data` |
|---|---|---|
| GET | `/api/v1/health` | `{ "status": "ok" }` |
| GET | `/api/v1/system/info` | `{ "name": "FORGE AI API", "apiVersion": "v1" }` |

统一成功 Envelope：`{ data, error: null, meta: { requestId } }`。错误 Envelope：`{ data: null, error: { code, message, retryable }, meta: { requestId } }`。未知路由、方法不支持、body 超限、CORS 来源拒绝和内部异常分别映射稳定错误码；内部异常消息不返回客户端。

预留 Project / Context、Canvas、Asset / AssetVersion / Material、Agent / Task / TaskRun、Workflow、Review、Export 和 Model Gateway 边界。路由处理器后续应调用 application Service，不得直接访问 Repository、数据库、对象存储或 Provider。

请求 `x-request-id` 仅接受受限字符与长度，不合法时服务端生成 UUID。分页、命令幂等、修订并发、身份和授权合同留待相应阶段，不通过空壳路由提前承诺。

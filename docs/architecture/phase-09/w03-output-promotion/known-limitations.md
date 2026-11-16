# W03 已知限制

- Canvas 保存目标为新建 Text 资产。已有资产追加版本继续由原 Output Card 路径处理。现有的不同保存命令可以分别创建资产，Canvas 保持对当前确认版本的查看入口。
- 浏览器同会话保存命令与已确认资产链接存入 sessionStorage。清除浏览器记录或换设备后，持久版本仍可通过授权资产链接读取，Canvas 不自动找回已保存回执。跨标签页各自发起的新命令沿用现有 Promotion 契约。
- 验证了数据库负载缺失、ACK 丢失、权限隔离和 API Server 重建。在代理断网、数据库 failover、多实例和浏览器存储被主动清除的组合场景上未做端到端验证。
- Image Promotion 仍为 **Blocked**。真实 Provider、自动资产化、批量保存、草稿归入 Project、生产部署均需独立批准。

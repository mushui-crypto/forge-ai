# PR #5 后本地集成记录

基线为 PR #5 合并提交 `28db7a4`，集成分支为 `codex/phase09-post-pr5-integration`。`ce29e61` 的 14 个路径均已核对，4 个与原提交一致，10 个采用后续工作区版本。

## 代码与自动化证据

| 提交 | 范围 | 已执行验证 |
| --- | --- | --- |
| `ce197b5` | 项目、Canvas、Director、Workflow、Output Card、资产与导出。包含迁移 022–024 和运行时所需的既有测试夹具调整。 | macOS Node 24.18.0 的 TypeScript、ESLint 和生产构建通过。Linux 隔离全量复跑 620 通过。 |
| `fd792ed` | 增加画布、Workflow、Director、Output Card、浏览器及解码隔离验证。 | ARM64 Linux Node 22.23.5、独立 PostgreSQL 17 和 RustFS、cgroup v2 下，`npm test` 630 通过、0 失败、0 跳过。另有 10 项 Linux 隔离回归通过。 |

迁移专项从只应用 001–021 的独立测试库开始，写入项目及上下文后依次升级至 024。测试核对文件名和 SHA-256、重跑后的清单、既有项目数据，以及会话、Output Card 版本和画布来源表。迁移采用正向追加，旧服务二进制在含新数据的数据库上回退仍待单独实测。

第一轮产品批次全量测试有一个 D1 媒体发布子用例停在 `paused`，父用例同时计为失败。临时观测复跑和原命令复跑均通过，未捕获该次暂停的底层异常。完整候选的最终隔离全量包含两项媒体测试，两项均通过。发布门禁按独立验收管理。

Chrome 157 当前界面专项使用独立 PostgreSQL 和实际 API、Worker，通过了 6 项检查。覆盖项目画布、Workflow 预检与执行、添加 Output Card、确认版本与固定文本下载、转为资产、刷新读回。执行器为确定性测试实现，现场未重新派发真实模型。旧 C02-02 和 C02-03 浏览器脚本仍等待进入 Workflow 模式前的连接锚点，旧 E1-A 脚本仍通过旧项目列表控件导航。这三项留作浏览器脚本适配回归。

## 能力和状态

| 范围 | 代码状态 | 验证与边界 |
| --- | --- | --- |
| Project | Implemented | 已用真实 API 和 PostgreSQL 验证默认项目、项目归属、幂等和首张画布复用。 |
| Canvas | Implemented | 已验证对象、层级、图层变换、绑定和画布来源。当前界面浏览器专项完成项目画布到 Workflow 执行。 |
| Game Director | Implemented | 项目会话、Worker、调用记录和恢复有集成覆盖。历史 D3 真实 Provider 证据保留，本轮使用确定性测试执行器。 |
| Workflow | Implemented | 受控 v2、绑定升级、图依赖、执行控制、失败、取消和已知输出恢复通过。Run Retry／Node Retry 仍受安全门禁，未知结果禁止自动重放。 |
| Output Card 与 Asset | Implemented | 已验证草稿、固定来源、版本不可变性、权限、下载、资产化和引用保护。当前界面浏览器专项覆盖确认、下载、资产化和刷新读回。 |
| Backend | Implemented | 隔离 PostgreSQL、RustFS、Worker、资源限制、迁移及 API 集成通过。 |
| 生产图片 Promotion | Blocked | P0-02B Deferred。目标环境 OOM 隔离、故障期间服务可达、恢复和发布审批另行验收。Image + Text 配置保持默认关闭及项目派发上限。 |
| E1-B／Review | Deferred | 现有决策继续适用。 |

## 回滚

1. 在部署审批下回退前后端成对构建，避免不同版本的工作台与 API 混跑。回退范围由部署流水线和功能依赖确认。
2. 将 Text 和 Image 相关配置恢复到部署前记录，保持生产图片 Promotion 门禁。待确认的 Worker Run 和输出先通过现有状态与收据核对。
3. 保留 022–024 及所写入的数据。逆向 migration、删除会话或 Output Card 数据、旧二进制读取新数据均需单独验证。只有经批准的灾难恢复才使用数据库备份，需先确定恢复点与之后写入的影响。

原始截图、浏览器日志、机器专属证据及大体积原型归入本地留档。已有批准 ADR 按原件收录，新增执行记录不变更既有审批。

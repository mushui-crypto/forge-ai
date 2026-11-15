# Workflow Output Card 保留接口

Server Mode 在项目内保存有序草稿和不可变的确认版本。首版最多收录 100 项带稳定槽位的已提交文本、PNG 或 JPEG。可跨同项目 Run 收集。旧 Attempt 的读取方式继续可用。没有槽位的旧结果不能加入卡片。

## HTTP 契约

基础路径为 `/api/v1/projects/{projectId}/workflows/output-cards`。读取需要当前 owner 或 editor 权限。写入沿用 Workflow 写权限、Session、CSRF 和 `Idempotency-Key`。以下路径相对于基础路径。

| 方法和路径 | 请求与响应 |
|---|---|
| `GET /?after={cardId}` | 分页列出项目卡片，供刷新和切换后恢复。 |
| `POST /` | 提交 `{name}`，返回卡片、`draftRevision` 和空 `items`。 |
| `GET /{cardId}` | 读取草稿和 `latestConfirmedVersion`，尚未确认时版本号为 0。 |
| `PATCH /{cardId}/draft` | 提交 `{expectedDraftRevision, items}`。每项为 `{executionId, outputId}`，顺序按数组保留。移除或排序同样提交编辑后的列表。 |
| `POST /{cardId}/versions` | 提交 `{expectedDraftRevision}`，返回确认版本与有序的固定结果。每个非空草稿修订最多确认一次。 |
| `GET /{cardId}/versions?after=0&limit=20` | 按版本升序返回 `{items,nextAfter}`。 |
| `GET /{cardId}/versions/{version}` | 读取指定版本的条目及端口、Attempt 和 Simulation 等来源信息。 |
| `GET /{cardId}/versions/{version}/items/{outputId}/content` | 仅解析该确认版本中的条目。复用 Workflow 内容接口的鉴权与校验，文本返回 `value`，图片返回现有 Base64 响应。 |
| `GET /{cardId}/versions/{version}/items/{outputId}/download` | 直接下载固定产物的原始图片或 UTF-8 文本。 |
| `GET /{cardId}/versions/{version}/zip?outputId={id}&outputId={id}` | 按确认版本的条目顺序打包勾选结果，最多 100 项、128 MiB。任一产物无法校验时整个请求失败。 |
| `POST /{cardId}/versions/{version}/items/{outputId}/promote` | 提交 `{name}` 新建资产，或提交 `{assetId, expectedRevision}` 为当前项目的同类型资产追加版本。返回 `{assetId, versionId, versionNumber}`。 |

确认后可以从当前版本或历史版本交付。下载沿用项目下载权限和附件响应。ZIP 和单项下载只读取确认版本里的固定产物。资产化复用现有图片验证、文本物化和资产版本事务，图片继续使用源 Material。追加版本需校验目标修订，同键重试返回原结果。

草稿修订冲突和幂等键异载荷返回 409。任一结果不可确认时，版本、条目与图片保留引用一并回滚。成功的幂等重放返回原响应，即使草稿已有更新。

草稿预览复用 Run 产物内容接口，历史预览通过指定确认版本读取。两种内容路径均接受 `?preview=true`，文本返回前 220 个字符，图片返回最长边不超过 160 像素的 WebP。缩略图从原对象即时生成，沿用现有解码隔离。

## 数据兼容与回退

迁移 023 新增四张 Card 表和产物槽位的复合唯一约束。既有 Run、Attempt、槽位和素材内容无需回填。确认版本通过复合外键保留槽位和 Attempt，图片额外使用 `output_card_version` 类型的 Material 引用复用现有存储保护。已确认的内联文本依赖原 Attempt 保留，未来若要物理清除这些 Run，需要先解决该依赖。

发布前在隔离库校验迁移和 [集成测试](../../../scripts/workflow-output-cards.test.mjs)，部署时保留数据库备份。需要回退应用时可恢复上一版服务并保留追加结构和历史引用。旧服务的 Material 删除仍检查该类型的引用。确认数据已写入后，应保留数据库结构，避免回退时失去产物保护。

## 验证命令

```sh
node --experimental-strip-types --test scripts/workflow-output-cards.test.mjs
```

测试使用专用本地 PostgreSQL 测试实例并创建临时数据库。完整图片验收需要同一测试环境的私有对象存储和受委托的 Linux cgroup v2 解码隔离。宿主环境缺少隔离时，仍可验证内联文本和草稿、版本接口。

## 真实图文与正式 Worker 验收

2026-11-15，在独立 PostgreSQL 数据库和 RustFS 桶上运行正式 Server Mode。启用 `FORGE_WORKFLOW_TEXT_ENABLED` 和 `FORGE_WORKFLOW_IMAGE_ENABLED` 后，运行表单提供「图文」模板。每次 Run 最多分派一次文本和一次图片请求，项目图片调用上限由 `FORGE_WORKFLOW_IMAGE_PROJECT_DISPATCH_LIMIT` 控制。图片沿用受限解码、暂存校验和不可变产物提交。

隔离 Linux 容器用仓库中的 systemd 单元启动 Promotion ingress、broker 和 decoder。API 使用独立非 root 身份，经 Unix socket 调用正式 Worker。为满足冻结单元的挂载路径，容器内创建了空的 `/run/docker.sock` 占位文件。

Chrome 启动两个真实 TokenBox 图文 Run，持久化记录为四次成功的真实模型调用。确认第一次的图片和文本为 Card v1，重跑后替换草稿并确认 v2，再打开 v1。历史预览原图、浏览器落盘原文件、ZIP 两个条目、以及资产版本读回的内容均与第一次运行一致。两次图片资产化分别获得正式 broker 的 `verified` 日志。新建和追加的图片、文本版本均指回第一次 Run。

| 产物 SHA-256 | 第一次 | 第二次 |
|---|---|---|
| 图片 | `2a10d44362a9ba5a5cdffb9e22e7bbb2244f249f2a300cf7fa8791d49d23630e` | `20295c9af11a398324ac30bd6f4bae2c4d878f723839634edb6a410ead9f549c` |
| 文本 | `462fd2978e0a1ce25c40a88371c438e2d7ed6573c856d2974ba7c4bdc1a69f00` | `8172411bd48bb67e2e1ef4d67c566be1bab39f15b05c43b50e7c58b3940d6596` |

## 画布来源

在 Server Mode 画布混选已保存的图片和文本，点击「添加到 Output」，选择新建或已有卡片。添加成功后进入该卡片草稿，可上移、下移和移除。确认版本支持历史预览、单项下载和 ZIP。图片继续引用原 Material，文本按添加时的画布修订保留原文。确认后的 Material 引用通过现有存储删除检查保护。

`POST /canvas-items` 新建并添加，`POST /{cardId}/canvas-items` 加入已有卡片。提交 `canvasId`、`expectedCanvasRevision` 和有序 `objectIds`，新建时另传 `name`。追加与新建事务一起提交。画布来源在通用卡片条目中用 `executionId: null` 表示，固定来源详情可从确认版本读取。

迁移 024 保留旧 Workflow 条目及外键，增加画布来源表及独立外键，无需回填。回退到只支持 Workflow 条目的版本前，先备份并保留 024 的表和素材保留引用。旧版本可继续读取原有纯 Workflow 卡片，含画布来源的卡片需要支持 024 的服务才能完整显示。

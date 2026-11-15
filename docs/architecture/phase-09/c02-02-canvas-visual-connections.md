# P09-C02-02｜Canvas Visual Connections

日期：2026-11-12。状态：**C02-02 实现与本轮验收完成**。代码、Chrome 可视化交互、连续两轮完整回归和文档交付均完成；未提交或合并代码。

## 实际实现

- 保留 Local 原有 DOM 无限画布、自由布局、图片/文本、分组、装饰线、平移缩放、对象编辑与资产/Agent 入口。新增 SVG Bézier 连线层，随同一 world transform 移动；没有新增画布引擎或依赖。
- Server 原有对象列表增加 DOM 可视化工作区，复用同一连接组件与协调器；文本创建和原 Binding 面板继续可用。Server 工作区本轮覆盖文本对象移动、缩放、平移、键盘定位及连接编辑，不将其声明为完整 Local 素材/Agent 工作台的迁移。
- Definition v2 是唯一正式图来源。按当前 Canvas 的每组固定 Binding revision 读取边，不写 Canvas edges 或第二套执行图；装饰线保持原有视觉语义。
- 新增/修改/删除只生成针对一条边的变更，保留其余边、节点、参数及 ID；正式 Service 保存完整不可变 Definition revision。

## 交互

选中已绑定 v2 节点的对象后显示右侧连接锚点。拖动显示临时曲线、合法目标轮廓及非法目标提示。释放到同 Definition、同 revision 的另一已绑定对象后打开轻量连接属性面板。未绑定对象、自连接、跨 Definition、缺失节点均拒绝。

锚点可通过 Tab 聚焦，Enter/Space 打开目标选择；Escape 取消。连接可悬停、点击或键盘选中，Delete/Backspace 删除；表单和可编辑文本保留自己的输入行为。删除同样明确提交新 Definition revision 和 G02 升级，不删除对象或节点。

| UI 类型 | 正式 relationType | 数据/执行语义 | 表现 |
| --- | --- | --- | --- |
| Reference | reference | 不传值，不调度；不进入执行 DAG | 低强调虚线、方向提示 |
| Dependency | dependency | 仅执行顺序；两端 portId=null | 橙色方向箭头 |
| Data | data | 必须有效输出→输入、Registry 类型兼容；隐含执行依赖 | 青色粗线、端口标签、方向箭头 |

同一对对象的多条边采用分离控制点。Reference 与 Dependency/Data 可以共存；相同 relationType/端点/端口的重复边拒绝。Data 继续校验输入基数，DAG 使用 data+dependency 的合集；Reference 不进入拓扑。

Local 全局 Undo/Redo 的历史包含连接命令和布局快照。正式连接撤销/重做产生新的 revision，经相同 Service/G02 流程提交，不回退历史存储。Local 恢复已删除边时仅接受本 Definition 历史中分配过的 ID。布局撤销使用当前正式 Binding，防止快照携带旧 revision。Server 提供明确区分的“撤销/重做移动”和“撤销/重做连接”；键盘在连接编辑上下文中撤销连接。刷新或切换作用域清空内存编辑历史，持久化恢复记录保留。

## 显式升级与契约核对

核对了 Approved ADR P09-01 与 Graph Contract R1-01：原文要求“用户显式升级整组绑定”，未要求独立第二次确认。“保存连接并升级当前画布”按钮明确包含此次授权，因此正常保存只需一次确认。Approved 文档未修改。

其他 Canvas 不自动升级。当前 Canvas 同 Definition 的全部绑定由 G02 在一个 Canvas revision 中提交；出现新版本时可通过“升级当前画布至 vN”显式调用同一 G02 Preview/Commit，不产生新的 Definition。

## 保存流程与恢复

1. 校验当前作用域、绑定组、端点和 Definition v2。
2. 在独立恢复 key 中先保存操作 ID、边变更、固定源 revision、预期 Canvas revision。
3. 经正式 Definition Service 保存，并记录**实际返回**的 target revision 与正式 Edge ID。
4. 调用现有 G02 Preview；allowed=true 才调用 Commit。
5. Commit 成功后重新读取 Canvas 和固定 Definition，更新连接投影与 Binding；此前不显示为已保存。

恢复 key：`forge.canvas.connection-operation.v1:<mode,actor,project,canvas>`。只保存操作上下文，不保存节点参数、凭据或完整执行图；不改写旧 localStorage key，也不迁移现有数据。

| 失败 | 行为 |
| --- | --- |
| Definition 写入失败 | 保留意图、相同幂等键和旧图；可重试 |
| Definition 成功但响应丢失 | 相同键重放正式服务收据，恢复实际 target revision |
| Preview/Commit 失败 | 不删除已保存 Definition；Canvas 保持旧版本，显示待恢复状态 |
| Canvas revision 冲突 | 显式重试重新读取 Canvas revision，再 Preview/Commit 同一 target；保留并发位置变更 |
| 目标节点缺失、不兼容、绑定组已被别人升级 | 整组拒绝；保持原绑定，允许结束恢复并重新加载/显式升级 |
| 网络超时或刷新 | 恢复上下文保留；不会按“再次保存”不断创建新 revision |
| 重复点击 | 同一协调器共享在途 Promise；UI 同步 busy gate；服务端持久化幂等 |
| 账号/项目切换 | 组件按作用域重建，旧视图失效；检查活跃状态阻止下一阶段与迟到 UI 回写 |
| 恢复存储不可写或损坏 | 在首次写 Definition 前失败；保留原恢复记录，不静默覆盖 |

Server Definition PATCH 原来缺少持久化幂等收据，本轮在原授权写事务内补齐 `workflow.update` journal receipt；包含 actor/project/definition/payload hash，并用事务 advisory lock 串行处理相同键。不是新版本系统，不修改 G02 收据机制。

“保留历史并结束恢复”只删除此操作的恢复指针，保留全部 Definition 历史和当前正式 Canvas。随后可以重新加载并显式选择已保存的新版本。

## 写入校验与执行边界

Registry 的所有输入节点都具有必填输入；若把“必填输入未连接”当成创作阶段结构错误，用户将无法添加第一条 Data Edge 或删除现有 Data Edge。因此新增 `validateWorkflowDraft`，复用同一 Graph/Registry/Port/DAG 校验，仅把 `REQUIRED_INPUT` 作为不可执行的创作状态保留。未知 Registry、伪造 manifest、无效端点、类型不匹配、基数超限、环等仍拒绝。

严格的 `validateWorkflowGraph`、执行持久化验证与 Runtime 保持原校验。缺失输入不会因此可运行，未接入真实模型或更改 Scheduler。新增专项断言同时验证“草稿可保存”和“严格执行校验拒绝”。

## 权限与隔离

- Local adapter 仅调用现有 Local Service；Server adapter 仅调用既有授权 HTTP API，无浏览器数据库访问。
- Owner/Editor 可写。Admin/Viewer 的 G01 summary 不含图，故不显示私有连接或写入锚点；不从摘要构造可写 Definition。
- Server 写入从 G01 detail 的白名单字段重建 Definition，不回写 `kind` DTO。
- Scope 包含 mode、actor、project、canvas；恢复不跨模式/账号读取。Local load 与队列保存增加项目代次保护，Server 退出/页面隐藏立即卸载旧画布。
- Chrome 发现 Local C01 bind/unbind 在项目锁内重复调用公共 apply 会重入 Web Locks；修复为复用锁内 applyChange，保持同一提交/校验边界。新增非重入锁测试及真实 Chrome 绑定验证。

## 验收记录

连续两轮由同一脚本顺序执行，全部退出码为 0。数量为各命令实际报告的测试执行数，包含套件间重复覆盖，不累加为唯一用例数。

| 检查 | 第 1 轮通过/失败/跳过 | 第 2 轮通过/失败/跳过 |
| --- | --- | --- |
| unit | 462/0/0 | 462/0/0 |
| postgres | 260/0/0 | 260/0/0 |
| C01 | 5/0/0 | 5/0/0 |
| G01 | 18/0/0 | 18/0/0 |
| C02-01-G02 | 18/0/0 | 18/0/0 |
| C02-02 | 11/0/0 | 11/0/0 |
| R1 | 21/0/0 | 21/0/0 |
| R2 | 24/0/0 | 24/0/0 |
| R3 | 29/0/0 | 29/0/0 |
| R4 | 1/0/0 | 1/0/0 |
| typecheck | 退出码 0 | 退出码 0 |
| lint | 退出码 0 | 退出码 0 |
| build | 退出码 0 | 退出码 0 |
| diff-check | 退出码 0 | 退出码 0 |

G02 的 Local 原子升级/回滚及 PostgreSQL 幂等/权限/冲突用例包含在 C02-01-G02 的 18 项中；C02-02 专项额外验证连接协调器恢复。R4 每轮均执行其完整内部负载矩阵和稳定性阶段。

Chrome 专项 **23/23 通过**（最终独立执行，0 失败）：真实鼠标拖拽、路径点击、三类边、端口、键盘目标选择/循环拒绝/Escape、删除、Undo/Redo、移动、缩放和平移、Definition 写入失败、G02 失败后刷新恢复、Canvas revision 冲突、Local/Server 窄屏、只读角色、Local 全局历史和 Ashfall 原有文本创作。测试使用 API/Service 仅准备合成 fixture 或注入并发，不替代 UI 操作。

既有 `p09-c01-g01-browser.mjs` 与 `p09-c02-00-browser.mjs` 也重新通过，覆盖 Editor、账号切换迟到响应、G01 去敏、Viewer/Admin、绑定刷新、跨项目、Local/Server 隔离和重复/混合版本拒绝。

截图：`c02-02-evidence/server-desktop.png`、`server-recovery.png`、`server-narrow.png`、`local-desktop.png`、`local-narrow.png`、`ashfall-original.png`。`source-hashes.json` 记录通过验收的相关源码摘要。

探索阶段发现并修复锚点事件捕获及 Local Binding 锁重入；曾将 Chrome 与共享测试库故障注入并行运行而遇到 503，最终 Chrome 在完整回归结束后单独执行并通过。上表只记录最终连续两轮，未把探索失败或未运行项计为通过。

机器可读记录：

- `c02-02-evidence/browser-results.json`：Chrome 实际 UI 检查。
- `c02-02-evidence/regression-results.json`：连续两轮全量回归，逐命令退出码、数量、失败/跳过及耗时。
- 原始回归日志保存在该 JSON 的 logDirectory，未将大型原始日志加入仓库。

运行入口：`npm run test:p09-c02-02`、`npm run test:browser:p09-c02-02`、`npm run test:regression:p09-c02-02`。

## 已知限制与未扩大范围

- Chrome 使用独立临时 profile、测试库和合成数据；没有删除用户画布或操作生产库。
- 尚未为超大规模 Canvas 图提供性能容量保证；R4 验证的是既有运行时，不等于连线渲染容量认证。
- G01 对 Admin/Viewer 隐藏 edges 的规则优先，因此只读角色不展示私有图；未放宽投影合同。
- v1 Definition 保持可读，不在拖拽连线时隐式升级 schema；正式创作入口要求 v2。
- Server 未迁移 Local 的图片/Agent/素材工作台；原 Local 已验收交互保持。
- Definition 与 Canvas 仍不是跨存储原子事务；已通过显式恢复闭环处理，不声称跨存储 exactly-once。
- 未修改 Approved ADR/Graph Contract，无数据结构迁移、SQL migration、新依赖或框架替换；未启动 C02-03/04、C03，无真实付费模型调用。
- 全部既有未提交修改保留；未提交、推送或合并。Notion 未操作。

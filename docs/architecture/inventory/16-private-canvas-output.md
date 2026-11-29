# Item40 / Issue80：私有草稿托管 Output

状态：Owner 事件 e830 已批准私有草稿直接保存和使用，仍仅本人访问；协调者通过 Orca item show 40 核实，这是 Orca 事件而非 Git 对象。候选未合并、部署或关闭 Issue。基线 fc21854 含 PR109；本次独立修订保留 3469f78 供原权限复审，不改写该提交。

## 单一授权合同

沿用 project/context/canvas 技术作用域，不自动转正式项目，不迁移旧数据。HTTP 验证活动 Session 与 CSRF；唯一 authorizeProject 校验活动 membership、项目未删除及 canvasDraftOwnerId==actor，站点管理员不越权。Output canvas 守卫只校验 canvas/project 归属。配置、selection、迭代、再生、历史与 promotion 保留原 Run/slot/AssetVersion 引用校验、revision、receipt fingerprint、CAS 和历史快照。

authorizeWorkflowActor 复用 authorizeProject 并校验活动用户。新私有任务必须从认证上下文取得 actorSessionId，Session user 与 actor 匹配；Worker 从持久 job.actor_id 与不可变 snapshot 继承，不接受外部 body 指定起源。开始节点、派发、slot 提交和成功终态发布复核授权及原 lease/fencing。正式项目维持不依赖起源 Session 的生命周期。授权失败保持404，不改成功或映射503。

## 快照兼容与旧任务准入

actorSessionId 是已有 schemaVersion=1 快照的可选服务端元数据；新私有 writer 必写，再计算原 snapshotHash。字段受原不可变触发器与完整性校验保护，不保存 cookie/tokenHash/CSRF，不修改旧快照字节或 hash。规范化 hash 实现提取到 snapshot-integrity，persistence 原验证导出保持兼容，避免 state 与 persistence 的值循环。

3469f78 的无条件缺 Session 拒绝会使升级前真实已准入的普通私有 Workflow queued/slot 失败、frozen 暂停；这不是已批准本人隔离所授权的破坏性迁移。本修订保留这类旧任务原先与 Session 无关的执行寿命，但不扩大为托管 Output 权限。legacy-private-admission 必须同时验证原不可变快照/hash、execution/project/workflow/revision 身份、非空冻结 executionPlan bindings 及 manifest 身份，使用冻结 registry 解析完整 definitionSnapshot 和 normalizedGraph、确认两者等价，并检查完整图没有任何 managed Output generator。仅缺可选字段不构成证明；含 actorSessionId（包括 null）或 canvasOutput、篡改 hash、混入未选 managed 节点均不进入兼容分支。新写入不能制造此类缺字段任务，外部 body 无入口选择 legacy。无回填、不可变快照修改或默认为终止旧任务。

旧普通任务不能恢复未知的起源 Session，因而旧 Session 退出后已准入任务仍按旧合同执行；活动用户、membership、draftOwner、项目删除及 lease/fencing 仍逐次复核，撤权仍拒绝。新普通和 managed 私有任务始终要求原 Session 活动，不借重新登录的 Session。新登录可读取已授权的旧历史及固定资产，但不改变任务起源。无法辨认的旧任务保持拒绝，不兜底放权；running 且无冻结响应的旧未知结果继续遵循既有 paused 恢复规则，不重派模型。

## 用户视图与原浏览器合同

复用既有 useProjectWorkflowNodes、Output 与 Industrial Creative 控件，不改画布布局。取消每个 Output 首次载入/结果发布自动取景；提供显式「定位 Workflow」按钮。保存、分支的显式请求绑定当前 draft/actor/authEpoch 与视图 epoch，两帧测量等待可取消；用户实际平移/缩放、后续请求、卸载或切 scope 取消旧意图及两帧。结果发布不夺回用户视图，刷新后由用户主动定位，不把脚本 scrollIntoView 当相机可用证明。

W02 保留零项目、创建前零付费模型、上传字节、对话恢复和账号隔离；真实选择创建图片工具后断言四个设置按钮，逐项展开并选择模型/数量/分辨率/比例，验证选择结果与焦点返回，再选择文本显式模型和自动模型。模型仅受控合成配置，设置不派发生成，不能用 composer 存在替代原四设置业务断言。

W03 保留两 Run 历史选择、原键丢回包恢复、唯一固定 AssetVersion、刷新和 Canvas 返回历史。首次生成、迭代提交、保存及查看资产使用真实 pointer，检查全 rect 在1440/390视区且 elementFromPoint 无遮挡；390 topbar 横向内容通过真实 mouseWheel 到达，测试不设置 scrollLeft、不调用 scrollIntoView。首次展开及用户响应间实际中键平移、两个异步 Output、SPA 卸载切 scope 后发布均检查相机保持。模态 Tab/ShiftTab 焦点留在可见控件，Escape 返回 opener。ArtifactReader 用真实复制与剪贴板逐字验证旧固定 UTF-8 正文；旧通用 execution-history 仅用于旧普通任务，managed 用实际版本历史。

## 升级与降级可执行验收

private-output-upgrade 从真实 fc21854 writer/API 创建独占库，构造 queued、running、frozen、slot 已提交未终态、completed，再切当前代码。对上述状态保留首次失败基线，并验证升级成功/原未知暂停、membership 与 owner 撤权、provider 派发次数、快照 payload/hash 原样不变、换 Session 历史和固定资产逐字读取、其他 actor404，以及浏览器旧历史/固定资产读取。另覆盖新私有缺 Session 拒绝、body 不能伪造、managed 即使移除字段并重算 hash 也不进入 legacy、快照修改被拒绝。managed slot 已提交后撤销起源 Session，恢复不能发布终态或重派，已提交 slot 行不变。

降级必须先停接收，使用当前兼容 Worker 排空，再启动旧 Worker。正例实际停止 HTTP listener、排空新普通和 managed 私有任务、核对待执行/冻结数为0后启动旧 Worker 并确认零派发；反例实际停接收后仍有未知/撤权待处理任务，阻止切旧 Worker。不能让旧 Worker 领取新私有任务，不删除快照或冻结响应伪造排空；无法安全排空时保留兼容版本处理并延后降级。本轮仅隔离演练，不执行生产部署/降级。

## 验收入口与依赖身份

npm run build 后运行 node --experimental-strip-types scripts/private-output-acceptance.mjs，依次 upgrade/private/普通 output/W01/W02/W03；每套规定前缀独占 PostgreSQL 库，finally DROP WITH FORCE。W02 使用独立 RustFS 验证真实上传，W03 禁止存储环境，provider 全为受控合成响应。Linux npm run test:pp-v11:linux 保留固定镜像、媒体隔离和私有 Phase B，升级 Chrome 场景由主机入口执行，不能把本机媒体 skip 算 Linux 通过。CI 接同一入口，无平行测试权威。

提交内 package-lock SHA256 为 bdf7627c347c969c877a487b8ec36f296e185a5ce29c0d99cdfa8b4a9a90a9fc。原作者旧日志所用 c3633f57624fab3c9f845915f1748ec5fe7589f1a02631160ae103426aba3b2f 是共享工作区未提交 dirty 锁，保留不改；其40通过/6媒体跳过与 Linux50通过不能冒称提交锁结果。独立安全复审另以提交锁得到 Linux50通过，属于独立证据。本修订在新冻结提交归档副本内 npm ci，重新记录提交锁、完整本地入口和 Linux 环境；最终命令、计数及清理见 /tmp/item40-ui-r2-report.md。

首次相机失败证明原实现迟到结果会夺回平移；/tmp/item40-ui-r2-baseline-pan.log 保留双尺寸前后 transform。旧任务破坏性基线 /tmp/item40-ui-r2-upgrade-baseline2.log；中间测试选择器、焦点恢复等待、顺序 Worker gate 死锁等首次失败也保留，不将其删除或改弱业务断言标绿。可用 skill 未包含 impeccable；采用原控件和最小交互修订。GitHub Actions 账户付款/额度阻塞，未刷重跑或改计费，不声称远程 checks 已验证；Issue 保持开放，提交后供两路定向独立复审。

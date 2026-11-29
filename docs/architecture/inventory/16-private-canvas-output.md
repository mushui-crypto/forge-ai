# Item40 / Issue80：私有草稿托管 Output

状态：Owner 已明确允许私有草稿直接保存和使用，仍仅本人访问；本地实施候选，未合并或部署。基线 main fc21854（含 PR109）。

## 合同与职责

沿用草稿已有 project/context/canvas 技术作用域，不自动转换正式项目，不迁移旧数据。HTTP 继续由身份层验证活动 Session 与 CSRF，由唯一 authorizeProject 校验活动 membership 和 canvasDraftOwnerId==actor；站点管理员不获得草稿访问权。Output canvas 守卫仅确认 canvas/project 归属，不再把私有性当作不可用能力。

执行持久化的两处 membership SQL 和 Worker 的三处 membership SQL 被同一 authorizeWorkflowActor 替代。该函数复用 authorizeProject，复核活动用户，并在草稿中锁定、校验任务起源 Session。Session ID 从服务端认证上下文写入已有不可变执行快照的可选 actorSessionId；不保存 cookie、tokenHash 或 CSRF。请求 actor 必须等于 Session user。Worker 从数据库 job.actor_id 与 snapshot 读取，不接受客户端 actor；开始节点、模型派发、slot 提交及成功终态发布均复核。正式项目任务维持原有不依赖起源 Session 的生命周期。

定义修订、receipt fingerprint、CAS、项目/canvas/Run/slot/AssetVersion 引用校验仍由原领域实现拥有，未建立第二套权限体系。HTTP 授权错误穿透 PersistenceError 原因，保留404，不映射成503。草稿 DirectCanvas 复用 useProjectWorkflowNodes 和现有控件，支持配置、历史、迭代、再生成和资产化；新保存节点、首次展开的生成结果与分支通过现有 workflowLocationRef 按已测量尺寸定位，避免窄屏操作区落在视区外；历史切换不反复抢占相机。保存弹窗通过所选Run读取固定流程名和完成时间，不把Output节点名当作流程来源。

## 历史与回滚

无 SQL 迁移或回填，旧定义和已完成 Run/固定资产版本继续读取。旧私有草稿的未完成任务若没有起源 Session ID，Worker 安全拒绝派发，已提交结果和历史不删除；用户在活动会话中显式重新提交新任务。撤权后已冻结的模型响应不发布，现有恢复协议将无法确认提交的执行保留为 paused，而非伪造成功。正式项目旧任务不需要新增字段。回滚到原版本保留新增快照数据，恢复原草稿功能限制；不要重写历史快照或擦除 localStorage/IndexedDB。

## 验收入口

DATABASE_URL_TEST 指向本机隔离测试 PostgreSQL（仅作为创建独占数据库的管理连接），配置独立 RustFS 和 Chrome，先 npm run build，再运行 node --experimental-strip-types scripts/private-output-acceptance.mjs。每套生成新的规定前缀数据库，串行运行 private/普通 Output Phase B、W01/W02/W03，finally DROP WITH FORCE；W03禁用S3环境，W02验证真实存储字节。Linux既有 npm run test:pp-v11:linux 增加独立private Phase B，保留媒体隔离强制门禁。CI接同一入口，不增加平行测试权威。

W03沿现行托管Output的迭代版本生成Run B，经结果历史采用Run A，再保留原资产化丢回包、原键恢复、固定版本正文与刷新断言；旧通用execution-history选择器不能代表托管Output版本历史。W02补随机监听端口启动前的有效loopback存储CORS，避免RustFS收到空AllowedOrigins；未更改上传字节与隔离断言。当前可用skill列表未包含impeccable，复用既有Industrial Creative控件与交互而不重做布局。

本地结果与剩余限制在最终验收补充记录；GitHub Actions账户额度阻塞，不手动重跑、不改计费，不用远程未执行checks代替本地证据。

## 可选快照字段的兼容保证

actorSessionId 是已有 schemaVersion=1 执行快照中的可选服务端授权元数据，不改变 normalizedGraph/Definition revision、数据库表或既有快照字节。新快照先增加字段再计算原 snapshotHash，因此字段被原不可变性和完整性校验覆盖；旧快照不添加字段，原 hash 原样校验。Worker 对旧正式项目任务沿原生命周期运行；对没有此字段的旧私有草稿未完成任务，不能推断或搜索任意活动Session替代，拒绝新派发/成功发布。已有完成记录及AssetVersion仍通过当前登录Session+属主授权正常读取。该有界兼容影响需要独立安全复审，不通过数据回填消除。

## 原浏览器断言与定位更新

保留零项目起步、创建前零模型调用、上传字节、CAS/幂等、刷新/重登、不同账号拒绝；W03保留两个独立Run、采用较早Run、丢回包原键恢复、只生成一个固定AssetVersion、刷新及返回Canvas历史。现行Output以迭代版本保持同一实例的Run A/B，结果历史替代旧execution-history DOM定位。保存/查看资产使用真实aria图标控件；窄屏先通过可见收起属性按钮关闭覆盖Canvas的Inspector，然后point helper检查目标中心elementFromPoint无遮挡、按钮全矩形位于390x844视区，再真实CDP pointer press/release，另保留已有键盘生成路径。每个关键鼠标动作打印W03 real pointer和实际rect，不将键盘成功等同鼠标成功。

文本Material当前使用ArtifactReader渲染Markdown，旧pre选择器已过时。改为真实点击复制完整内容，并读取授权浏览器clipboard逐字比较原UTF-8正文；数据库sha256/来源/固定版本断言继续保持。W02当前Agent模型选项按工具按需显示，旧固定四按钮断言改为真实可操作的新消息/发送/文本导入与重开继续对话控件，保留原消息持久化与账号隔离断言。

## 会话与降级的具体边界

私有任务的起源Session被撤销或过期后，Worker不能借用同一用户的另一活动Session继续派发/发布；已派发且冻结响应按现有恢复状态保留，不能冒充成功。当前会话重新登录只能读取已有完成历史并显式提交新任务，不会改写旧快照的授权身份。HTTP历史读取使用本次活动Session，不要求历史Run的起源Session仍活动。

回滚旧镜像不能仅关前端入口：旧Worker不会理解新增会话约束，因此必须先停私有新任务接收，通过当前兼容版本完成或取消所有新私有在途任务，并核对没有待领取/待发布的私有任务后再切换旧Worker。存在outcome_unknown或冻结待提交时保留兼容Worker处理、延后降级；不得让旧Worker领取新私有任务，也不删除历史/冻结响应来伪造安全回滚。本轮不执行部署或降级。

## 最终本地验收（2026-11-29）

基线fc21854，未提交lockfile差异；原lock SHA256 c3633f57624fab3c9f845915f1748ec5fe7589f1a02631160ae103426aba3b2f。最终统一private-output-acceptance入口在唯一串行隔离PG和独立RustFS上，private Phase B 14通过/3媒体条件跳过，普通Phase B 13通过/3媒体条件跳过，W01 5/5、W02 4/4、W03 4/4，合计40通过、6条件跳过、0失败。Chrome真实1440/390，W03四个关键控件均pointer press/release并验证按钮全矩形在视区和elementFromPoint命中；390查看资产rect为x283/y396/w32/h32。上传字节、退出重登、来源/固定版本、原键丢回包恢复、UTF-8全文复制和Canvas返回历史全部保留。

LinuxKit aarch64、cgroup v2、1.5GiB容器的完整既有入口另行全通过：P09-D 13、P003A 2、正式Output B 16、私人Output B 17、批次及AssetWorker集成2，共50通过、0失败、0跳过。媒体隔离和私有Output图片路径实际执行，没有把本机媒体skip算通过。首轮Linux曾在D01-C等待5秒投影门禁超时，未改断言或产品恢复逻辑；最终完整入口重跑50/50通过，保留两轮日志供查。typecheck、Lint（305脚本语法+ESLint）、生产build、git diff --check通过；HTTP handler/冻结router差分7/7通过。

本机证据：/tmp/item40-freeze.log，/tmp/item40-freeze-w01、-w02、-w03截图，/tmp/item40-linux-final/（含镜像ID、内核、cgroup、连接和进程统计），/tmp/item40-handler.log、item40-lint.log、item40-typecheck.log、item40-build.log。前期失败包含过时图标/历史/ArtifactReader选择器、窄屏Inspector覆盖和脚本字符串转义，均保留日志，没有删除原业务断言来标绿。原404的9请求脱敏基线仍在/tmp/item40-http-evidence.json。

所有provider为受控合成响应，真实付费模型0；无生产数据库、部署、schema迁移或回填。GitHub Actions账户额度受阻，CI仅接线，远程运行与独立复审仍待，不声称远程checks通过。Issue80保持开放。

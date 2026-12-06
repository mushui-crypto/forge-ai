# 应用发布流程（Item48 R6 固化）

本目录记录实际成功发布的 R6 流程及仓库版改进。脚本位于 scripts/release/workflow；它们是需要逐次审核配置和授权的运维工具，不会自动部署。现有 docker-compose.postgres.yml、docker-compose.storage-test.yml 是本地测试设施，不能作为生产 Compose。

## 来源与证据边界

已发布源码 2c3477f894414ceef519408a1d24817fc700e378；当时 daemon 返回的运行不可变身份 sha256:289d985db1d35faf1a2af2b5d27e5654d6a6effcb522b63475fd731f8ad08926，linux/amd64。该环境使用 containerd manifest-list 身份，不能与 config digest 混用。revision label 单独不能证明源码身份。基础身份 sha256:2e51ffc405d8780dd14427e5cb2c897db061cf4a78bb1bcf1169f3dd8c025ad1；产品归档摘要 687ed6a7e5af74d7667962876155dc09cf419597bfaa33a5c81c497bab1a4a46。这些是历史时点身份，不代表当前在线状态。

原始本地冻结目录及原 SHA256SUMS 已丢失。2026-11-29 按协调者只读白名单从已知冻结目录恢复14个常规文件，检查最终路径及文件非符号链接后逐个读取，远端和本地摘要一致。item48-recovered-sha256.json 是**本次恢复清单**，不是原清单；历史原清单自身摘要475dfc78b075cc31b638d2d6c8c0c0a254d4e4c9f088c332beb15fe7b2d9731f不能用于声称恢复了其字节。未读取env、配置JSON、账本或业务备份。仓库版已参数化且有差分，不声称逐字等于冻结R6。

R3裸 FROM sha256:ID 被 BuildKit 当作 registry 引用，失败在维护前；R4 COPY 合并导致891个多余文件（含AppleDouble及旧chunk），严格清单拒绝；R5 Caddy validate/reload成功但路由排序使POST仍405，门禁失败后恢复原配置，未停机迁移；R6 route包住原handle后四写方法503成功，停机备份隔离恢复和051迁移完成。首次启动health瞬时502使脚本保留维护，随后有界只读复核和明确reopen恢复，约75秒维护窗口，精确app停机秒数未获证。上述历史不可被新回归覆盖。

051 checksum 2f331c65c1819229a3b0526fcaf61bd16f13c64b37f92abf412f68339641f2；原证据仅证明旧迁移runner接受新账本，不证明全部旧Worker可消费新任务。Item43仍开放，GitHub billing未启动CI不算绿；生产双账号历史资源/私有草稿、完整媒体、付费provider及Mac交互稳定性未在本次重新验收。

## 操作前准备

仅在获授权的Linux发布主机，由单一可信操作者执行；依赖Bash、GNU timeout/flock/sha256sum、Python3、Docker Compose。Docker daemon、本地专用base tag及同网受信容器属于信任边界。没有内部旁路写入是前提，公网门禁不是网络隔离；发现内部写流量应停止。命令超时不表示daemon操作已取消，需核实操作是否仍运行，保持维护。

将 profile.example.sh 复制到受控私有目录，填入明确非秘密配置并审核原站点完整片段。用 shell 的 set -a/source/set +a 导出配置；不要提交实例配置、解析后的Compose环境、token或备份。原站点文件必须是已审单站点完整片段，其他站点不能包含于此；生成器拒绝未知/重复片段。脚本假定生产 compose.yaml + compose.override.yaml 及 app/db 服务。设置 `RELEASE_WORKER_MODE=required` 时必须提供并验证内部 Worker；只有确认部署未配置 Worker URL/服务时才可设置为 `absent`，此时签核明确记录跳过 Worker 检查，不代表 Worker 功能可用。未知或部分配置应停止发布并先核清布局。

从目标提交的干净隔离checkout以锁文件构建dist，导出dist/src/server和精确五行 Dockerfile.release（见dockerfile.py期望）。使用 freeze.py TARGET_SHA EXPORT_DIR MANIFEST_DIR 验证src/server与Git全部路径/字节并生成两份清单；dist必须另外保留锁文件、构建命令和日志证据，hash相同本身不证明构建来源。归档使用这同一目录的普通文件列表，避免macOS AppleDouble；归档必须精确匹配archive-manifest.json，未知文件、重复项、链接、越界路径均拒绝。私有设置 RELEASE_PROVENANCE、RELEASE_ARCHIVE_MANIFEST、RELEASE_ARCHIVE_SHA；另逐项冻结脚本、配置、归档和清单摘要交独立复核。不要覆盖或复用失败stage；先保留历史，再用新空目录。

RELEASE_APPROVED_SHA必须精确等于审核目标，仅是防误执行闸门，不替代owner授权。prepare.sh核对旧tag不可变ID，通过专用本地tag使BuildKit解析，构建前后核tag、验证基础层前缀和平台、提取完整三目录核全部路径及hash。只在派生镜像层删除固定/app/dist、/app/src、/app/server，然后恢复User1000；不删宿主数据、node_modules或配置。

## 切换、失败恢复和签核

1. deploy.sh核当前旧身份、候选严格内容、私有配置除image外全部一致；保留原Compose/site，配置JSON仅落主机私有备份目录。
2. 真正Caddy validate/reload后对安全health路径POST/PUT/PATCH/DELETE逐个要求503。任何失败立即停；检查磁盘与运行配置是否一致，原配置恢复也须validate/reload及实际HTTP，不因marker存在跳过门禁。
3. zero.sql只读统计完整持久恢复集合：Agent/Workflow非终态、Output非published/retained、独立model pending/unknown、orphan、node attempt、upload未清理、derivative、batch、project删除及storage删除。SQL失败/未知/非精确零即停，禁止取消、删状态或调用模型求零。
4. 停app（45s）后第二次zero，覆盖跨reload已受理请求和内存Worker竞态；不能只凭第一次零或503跳过。
5. 停机pg_dump，使用源PG不可变镜像、network none空白临时容器完整pg_restore，逐行比较恢复账本；EXIT清理自建容器及匿名卷。失败保持停机与门禁，禁止把目录可读当可恢复。
6. 再核候选内容，用同一不可变候选运行迁移器（--rm），不down migration、不覆盖业务库；启动同ID后检查实际运行身份。
7. 仓库版ready最多10次，curl与sleep的合计预算为10×2s+9×1s=29s；这不是整个函数的硬截止时间，每轮最多两次Docker inspect仍分别受900s CLI超时约束，最多20次共18000s，因此配置的命令/等待预算合计最多18029s，另加Python、本地执行和调度开销；只重试连接失败/502/503，容器退出、身份变化、其他HTTP或200错误JSON立即失败。不会扩大原900s Docker CLI上限，ready不自动回退或开放。
8. 在门禁保持时，提取该不可变镜像dist并执行只读探针。默认 `RELEASE_WORKER_MODE=required`，运行 `probe.py PUBLIC_ROOT EXTRACTED_DIST INTERNAL_WORKER_URL`；匿名Worker health须401、Bearer须200并与私有 `RELEASE_WORKER_EXPECTED` 完整JSON精确一致，token仅环境传入不输出。仅在已确认 Worker 未配置时，显式设 `RELEASE_WORKER_MODE=absent` 并运行 `probe.py PUBLIC_ROOT EXTRACTED_DIST`，探针须打印跳过原因。两种模式均核所有根页引用JS/CSS逐字hash。历史资源/私有隔离只用既有合法会话，未验项明确记录，不能以mock替代。
9. RELEASE_READ_ONLY_SIGNOFF=yes reopen.sh RECOVERY_DIR核恢复摘要、当前已知身份及expected.id、真实门禁、zero及health，再恢复原site/reload，检查GET200、原安全POST405。恢复后探测失败可能入口已开放，应如实记录。
10. rollback.sh RECOVERY_DIR也必须真实门禁、完整zero、停机后二次zero，才允许旧Worker启动；零/未知不能交给旧Worker消费，保留兼容Worker和维护。仅应用回退，不整库还原Receipt/AssetVersion/业务对象；再次只读签核后单独reopen。

恢复目录由mktemp及umask077创建为0700；umask077使新建普通文件通常为0600，但cp -p明确保留来源权限，不承诺恢复目录内每个文件都是0600。0700目录是阻止其他用户读取复制配置的现有边界，需保持其所有权及祖先目录可信；不自动扩大权限，也不为统一文案修改原站点权限；保留原镜像、失败stage/日志与必要备份，不全局prune。recovery.sha256用于意外损坏检查，不是抗恶意篡改签名。expected.id是本机可信操作者签核记录，当前身份仍须属于记录的旧/候选集合。

## 回归与交付状态

每次push/PR由实际ci.yml中独立且无条件的release-workflow-fast job运行 bash scripts/release/workflow/ci-fast.sh，包含所有Shell逐个bash -n、Python编译及快速安全回归；不依赖npm或Docker，缺Python/语法错误/测试失败均非零阻止此检查。分支保护是否将该job设为required由仓库管理员设置，本改动不冒称更改了保护规则。其回归底层为 python3 scripts/release/workflow/regression_test.py；覆盖真实变换执行、旧COPY/AppleDouble严格拒绝、固定删除范围、未知user、启动502→200、401立即失败与连续502有界结束。bash -n检查全部shell，Python compileall检查脚本。

真实Docker组成本更高：本地使用 bash scripts/release/workflow/ci-docker.sh BASE_ID CADDY_ID PG_ID（底层docker_regression.py），或明确workflow_dispatch且release_docker=true运行独立release-workflow-docker job，按已核multiarch digest拉取三枚镜像；普通push/PR不运行Docker组，因此其未选择不是Docker PASS。显式选择后，缺daemon/镜像/Python或注册表失败必须失败，不得转换为skip或冒绿。镜像更新需重新核上游manifest架构及机制验证，不能改成可变tag。具备Docker时底层使用 python3 scripts/release/workflow/docker_regression.py BASE_ID CADDY_ID PG_ID，三个参数必须是**本地已有**不可变镜像ID，BASE为含sh/mkdir/touch的基础镜像（例如Node），Caddy含BusyBox nc。脚本仅本地合成fixture：容器network none，真实BuildKit带陈旧/AppleDouble基础替换并保留依赖哨兵、完整内容清单与错误层负例、同版本Caddy正常/维护/恢复普通与storage四写方法及对照站点矩阵、R5语法合法但路由失效负例；实际调用backup.sh完成空白PG整库dump/restore及账本比较，坏dump拒绝且EXIT清理；实际ready.sh用宿主loopback合成HTTP和真实容器inspect验证初始502/503后成功、401/坏200立即失败、持续502十次耗尽、错误身份及退出容器在HTTP前拒绝；finally清理自身容器/卷/tag，保留原镜像和build cache。不读生产Compose，不连接生产或付费模型。真实跨reload旧连接关闭/重连与迁移051旧runner兼容仍沿历史限定证据，不冒称本地新增证明。

初次交付时Docker daemon不可达；后续经授权诊断为Docker Desktop未运行，通过后台正常启动恢复，本地真实容器回归已通过，详见 [本地验证记录](item50-local-validation.md)。无需刷billing CI重跑。脚本回归不替代每次发布真实Caddy实际503及私有备份恢复。

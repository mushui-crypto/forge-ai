# Item50 本机真实容器验证（2026-11-29）

本机 Docker Desktop Linux/arm64；未连接生产 daemon。最初 desktop-linux context 指向本地 Unix socket，但 Docker Desktop 未运行；无 DOCKER_HOST/DOCKER_CONTEXT 覆盖，default context 的 socket 亦指向同一实例。经授权以 `open -g -a Docker` 后台启动已安装运行时，未改全局配置、安装、拉取镜像或对现有容器执行重启命令。Docker 自身按原策略自动启动了既有容器，未停止它们或恢复运行时至关闭状态。

复用本地已有不可变镜像：

- Node22 Bookworm slim：sha256:e9f565d32859f0cbfb52125eafe8be39390f24dac302dc3cdf566e8ba3ab21ee
- Caddy 2.10.2 Alpine：sha256:4c6e91c6ed0e2fa03efd5b44747b625fec79bc9cd06ac5235a779726618e530d
- PostgreSQL17 Alpine：sha256:3540c0362c809df084ffac0ae69fe794515f9de92692f02178bcdce0ef0302ac

运行 `DOCKER_CONTEXT=desktop-linux python3 -u scripts/release/workflow/docker_regression.py NODE_ID CADDY_ID PG_ID`，最终 exit0。容器均network none；ready的合成HTTP仅监听宿主127.0.0.1随机端口，无生产配置、业务数据、provider或计费调用。

## 结果

真实BuildKit通过专用本地tag解析已核身份基础，调用仓库dockerfile.py生成固定三目录删除层，继承旧文件与AppleDouble的基础被精确替换，依赖哨兵保留。提取镜像三目录，实际provenance.py完整清单通过；加入多余旧文件即拒绝。base_layers.py核真实inspect继承层及平台通过，修改第一基础层的负例拒绝。

同版本Caddy v2.10.2的实际TCP HTTP矩阵：正常、维护、恢复各20项（目标站点普通/storage路径，GET及POST/PUT/PATCH/DELETE；其他对照站点同矩阵），共60项通过。维护四写方法503，正常/恢复普通写405、GET200，storage201；对照202不变。R5独立route与原handle并列的负例实际validate/reload成功，但POST405非503，复现排序缺陷；仓库config.py包入共同route的门禁随后实际通过。未只凭validate判断。

实际ready.sh结合真实容器inspect及loopback HTTP：502→503→200三次成功；401与错误200正文一次立即失败；持续502精确十次后失败；错误身份和已停止自建容器在HTTP前拒绝。没有扩大超时或忽略错误。

实际backup.sh通过窄Docker Compose路由适配运行于空白PG：有效dump用同不可变PG镜像、network none完整恢复，源/恢复账本一致；合成坏dump真实pg_restore拒绝。两个分支均核恢复容器EXIT后不存在，匿名卷随rm -fv清理。原始合成库仅含fixture schema_migrations；这验证备份机制，不代表051迁移业务或旧Worker兼容范围扩大。

4项快速回归、所有Shell逐个bash -n、Python compileall、git diff --check亦通过。没有产品代码变更，未重跑产品全测。

## 失败、清理与范围

首轮真实运行发现测试入口的Caddy合成单行配置导致进程退出，失败日志保留；修为合法多行配置并增加日志诊断后通过。该修复仅在回归入口，不改生产片段算法。后续增加R5排序、真实ready、直接backup.sh及负例，再运行更新后的完整入口成功。

所有自建release-regression前缀容器、tag已清理，最终列表均为空；不全局prune，基础镜像和BuildKit缓存保留。只对自建Caddy执行过stop，用于ready退出负例。运行时保持开启，不影响其他任务的既有运行状态。

持久本机证据目录 `/Users/dq/item50-release-validation/`：docker-first.log（失败）、docker-second.log（初版通过）、docker-final.log（直接backup/ready通过）、docker-reviewed.log（最终含排序负例通过）、docker-version.json、local-images.txt、unit.log、remaining-containers.txt、remaining-tags.txt及SHA256SUMS。日志是合成数据，无凭据。此处不提交大型日志。

本轮是arm64本地机制验证，不能冒称已验证生产amd64镜像/站点或重新发布。跨reload既有连接、051旧runner账本兼容仍沿Item48历史限定证据；独立复审、Item43、GitHub billing、生产交互未验边界保持。不得合并部署或刷CI重跑。

## 独立复审后定向补齐

独立复审对e2cee484机制限定PASS，并独立重跑完整真实Docker组通过；指出快速Shell/Python回归无CI消费者。本轮在ci.yml新增无条件release-workflow-fast job消费ci-fast.sh，并增加显式workflow_dispatch输入选择的Docker组及ci-docker.sh；Docker组普通PR不运行，不能算其通过，显式选择后缺环境/镜像/注册表必须失败。三枚固定multiarch digest已只读核上游manifest，均含linux/amd64及arm64，没有更换为当前可变tag。

本轮快速入口正例、注入坏Shell/坏Python负例、缺Python/缺daemon/缺参数非零失败、YAML语法和无条件快速job/显式Dockerjob合同检查通过；证据ci-targeted.log。仅修改ready注释及权限/预算文案，不改函数、发布审批、门禁、排空、备份或迁移约束，因此未重复独立审已通过的真实Docker全组。新CI触发是否实际运行仍以GitHub状态为准，不因本地通过声称Actions绿。

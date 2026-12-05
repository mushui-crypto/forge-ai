# 项目规则

1. 删掉多余的标语、说明文字和次要标签。
2. 每次修改都要兼顾用户体验、开发体验和 AI Agent 的使用体验。三个都要变好，而且不能破坏现有功能。
3. 项目以 shadcn/ui for Figma 为初步组件库；后续开发优先使用与其对应的 shadcn/ui 组件，并维护一致的设计令牌与交互模式。
4. 先检查现有实现，保护已完成的页面、交互与 Industrial Creative 视觉；不要擅自重写画布、更换核心框架或引入无明确收益的依赖。核心数据结构迁移、大规模移动文件或框架迁移须先提交方案并等待确认。
5. 保持画布、Agent、Workflow、Asset 和 UI 的职责边界；UI 与画布不直接调用模型供应商。未来服务端以适配器接入模型，mock 与真实服务通过明确接口替换，避免循环依赖和过度抽象。
6. 不把密钥放到前端或 `VITE_` 环境变量；不提交凭据、真实用户数据或大型生成素材。保留现有 localStorage 数据，任何迁移须提供校验、回滚和兼容方案。
7. 遵循 `docs/architecture/README.md` 的现状、提案和品牌规范；提案不是当前实现。适用时运行类型检查、Lint、测试和生产构建，报告真实结果。
8. 未经授权不公开或上传仓库，不直接推送远程 main；不提前开发完整后端、微服务或复杂基础设施。
9. 页面 UI 相关任务持续应用可用的前端设计 skill（当前优先使用 impeccable）做体验检查与打磨；改动前阅读对应 skill，并结合现有 Industrial Creative 规范审视信息层级、可读性、控件状态、键盘与窄屏体验。Skill 是持续质量基线，不代表每次都重做界面；优先做有证据的小幅优化并保护已验收交互。

## PP V1.1 Linux 验收

从仓库根目录运行 `npm run test:pp-v11:linux`。入口调用 `scripts/pp-v11-linux-acceptance.sh`，运行媒体安全、图片生成、Workflow Output Phase B、正式批次和 Asset Worker 集成测试。

使用 Docker Desktop 的 LinuxKit 或 Linux Docker Engine。Docker daemon 需要支持 cgroup v2、私有 cgroup namespace、特权容器和可委派的 `memory` / `pids` 控制器，并允许挂载当前仓库路径。测试容器限额为 1.5 GiB，宿主还需为 PostgreSQL、RustFS 和镜像构建留出资源。宿主需有 Bash、Git、OpenSSL 和 shasum。首次构建需要能访问镜像仓库及 npm registry。

默认日志写入 `docs/architecture/pp-v11/evidence/linux-*`，可通过 `FORGE_V11_LINUX_EVIDENCE_DIR` 指定私有输出目录。此入口使用独立容器和内部网络，适用于可运行特权容器的测试宿主。Linux 验收脚本固定 Node 22 Bookworm、PostgreSQL 17 Alpine 和 RustFS 的镜像 digest。测试镜像安装 procps，用 ps 核验解码进程的内存，npm ci 使用 package-lock.json。更新时用 docker buildx imagetools inspect 核对上游 manifest digest 和目标架构，更新脚本和 Dockerfile 中的对应引用，再从干净工作区运行本节入口。环境、架构、内核和测试镜像 ID 见输出目录中的 environment.txt。

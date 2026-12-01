# ADR-033：云端导出下载只设置一次截止时间

基线 main 13d1d2b。CloudExportWorkspace 的生成和下载分别要求 60 秒。生成调用支持单请求超时的 post；下载原本将 60 秒作为取消信号交给 apiClient.download，客户端再与默认 15 秒信号做 any，导致前者不能延长下载。基线在实际 CloudExportWorkspace 组装的 backend 上记录到 [60000,15000]；虚拟时间到 15 秒时，fetch 在返回文件前抛 AbortError。

**选择与删除检验。** 把客户端默认超时提高到 60 秒会改变 GameEngineStarter、WorkflowOutputCards、TextExportPanel 的下载；遇到调用方 signal 就完全跳过默认超时则使普通可取消下载失去截止时间。保留 apiClient 对超时与主动取消的组合，在既有 download 上支持与 get/post 一致的可选 timeoutMs，只有 CloudExportWorkspace 声明 60 秒，删掉调用方独立创建的计时器。默认下载仍是 15 秒或 client 配置，主动取消不变。服务器、文件字节、MIME 和历史导出记录不变，不改页面交互。

**验证。** 新用例调用真实的 CloudExportWorkspace 下载适配与 apiClient，Vite SSR 只把展示子组件替换为读取 backend 的探针；模拟时间和网络响应。旧版新增用例失败（AbortError），与 C4 既有用例合跑 3 pass / 1 fail。候选可在 15 秒之后返回文件字节，虚拟 60 秒到期中止，其他下载默认 15 秒，调用方主动中止仍生效。命令：`node --experimental-strip-types --test scripts/{cloud-export-download,p085-c4-client,p085-a-api,export-file-builder}.test.mjs`，15 pass / 0 fail / 0 skip。把默认值统一改为 60 秒或去掉主动取消信号，两项独立变异各触发一次失败。typecheck、lint、build 均通过。本次没有实测 60 秒墙钟、浏览器落盘、大文件或慢速存储，不从模拟计时推论生产发生率。

**下一批边界。** 本次没有统一整个 MembershipWorkspace 的 fetch（base URL、CSRF 来源、幂等写入方式不同），也没有更改文本、ZIP、图片或其他入口的默认值。两个真实标签的签名 URL 通知、日志跨进程关联、授权并发、动态模块引用仍按 inventory/32 和 2b084cd 的 inventory/31 保留。达到此独立变更的复审边界后冻结，不扩大为全站改时限。

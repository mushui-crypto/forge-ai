# P0-02B PR-A｜实际证据

2026-11-16，北京时间 21:59。Docker Linux arm64 6.12.76-linuxkit、cgroup v2、Node 22.23.5。默认镜像构建的 Docker Hub token 请求超时，使用锁文件一致的本地镜像。测试容器使用内部网络，无外部 Provider。真实付费模型调用 **0**，专项数据库模型 Invocation **0**。

| 镜像 | SHA-256 |
| --- | --- |
| forge-output-worker-systemd（使用镜像内 Node、socat 和 Linux 依赖） | `9b322eacbd782cab28279f987ace513603b0d3efa6d94f8fefb27b1590e10335` |
| postgres:17-alpine | `3540c0362c809df084ffac0ae69fe794515f9de92692f02178bcdce0ef0302ac` |
| rustfs/rustfs:latest | `b81d16a90ee25bd9511280127ca1471788c6e874cf0f0da759645f46b2dc1d74` |

## 故障与恢复

| 场景 | HTTP | 叶组 oom / oom_kill / oom_group_kill | 叶组 peak (bytes) | 父组清理后 current (bytes) | POST 耗时 (ms) |
| --- | --- | --- | ---: | ---: | ---: |
| oom-before | 503 | 1 / 2 / 1 | 268435456 | 1273856 | 1992.5 |
| oom-during | 503 | 1 / 2 / 1 | 268435456 | 1368064 | 961.4 |
| oom-repeat-1 | 503 | 1 / 2 / 1 | 268435456 | 1413120 | 690.2 |
| oom-repeat-2 | 503 | 1 / 2 / 1 | 268435456 | 1613824 | 509.1 |
| oom-repeat-3 | 503 | 1 / 2 / 1 | 268435456 | 1642496 | 240.0 |

五次 decoder 均以 SIGKILL 退出，叶组内核 OOM 计数增长，watchdog 未触发。API 在 sibling cgroup，父组及容器根无本地 OOM。每次释放叶组，无残留任务 PID。清理后父组约 1.21–1.57 MiB，五次短负载不足以判断长期内存漂移。故障 HTTP 为 `503 MEDIA_WORKER_UNAVAILABLE`，在 API 日志中通过 requestId 关联 Worker taskId。新 JPEG 由无故障接缝的真实 decoder 核验，返回 **201**。固定版本与收据各增加一个，同键重放无重复派发或写入。

## API 与数据库可用性

| 探针 | 成功/总数 | 最大耗时 (ms) | 最大发起间隔 (ms) |
| --- | ---: | ---: | ---: |
| health | 169/169 | 53.08 | 86.10 |
| outputs | 129/129 | 89.60 | 121.04 |
| fixedVersion | 135/135 | 63.58 | 95.00 |
| db | 170/170 | 19.05 | 63.30 |

API PID 始终为 269，RSS 136912–151232 KiB。HTTP 探针均为 200，PG 均返回 1。探针覆盖故障请求前、故障注入至观察退出阶段与恢复后。观察到的退出至叶组删除仅约 1–5 ms，当前采样无法证明每次真实 OOM kill 至清理间有成功响应。建议正式验收要求每个已关联的故障窗口均保留成功的健康和业务读取样本，全程无探针失败。生产 SLA 由独立验收确定。

## 数据完整性

基线含 13 个合成 Output、13 份可读对象、2 个固定版本与 2 个 Promotion 收据。五轮失败后，11 张项目表逐行深比较和全桶对象键、长度、SHA-256 一致。原 Output、Material、固定版本、引用和任务状态均保留，无部分版本、悬空引用、失败请求成功审计或收据变更。恢复追加一个 Asset、Specification、Version、Material 快照、引用和收据，原对象和其他业务行一致。每个失败请求只派发一次。证据包含合成项目与记录标识，未采集 Cookie 或凭据。

## 实际回归

| 命令 | 结果 |
| --- | --- |
| `FORGE_OOM_TEST_IMAGE=forge-output-worker-systemd scripts/p09-oom-acceptance/run-isolated.sh oom` | 5 通过、0 失败、0 跳过，含父测试。 |
| `FORGE_OOM_TEST_IMAGE=forge-output-worker-systemd scripts/p09-oom-acceptance/run-isolated.sh regression` | 34 通过、0 失败、0 跳过；D1 内层 B04 另 49 通过。覆盖 C02-04A/B、D1、D2/D3 Stub、W03 HTTP、Asset API 和权限。Chrome 与历史实机 Crash 未复跑。 |
| `npm run typecheck`、`npm run lint`、`npm run build` | Node 24.18.0，均退出 0。 |

首轮真实 OOM 后夹具因内核 `oom_kill=2` 与原断言固定为 1 而退出，已改为从零增长并复跑。首次回归因 D1 无 `.env.postgres` 失败，W03 缺独立 fixture URI 而跳过。随后尝试额外挂载时 Docker 拒绝在只读目录建挂载点。D1 改用已提供的测试连接配置，W03 创建独立命名库，复跑通过。首次 typecheck 在依赖安装完成前退出 127，安装后复跑通过。

## 原始结构化证据

`ts` 与探针 start 均为同一测试进程的单调钟毫秒。`at` 为 UTC。下列 JSONL 还原 TAP 对转义换行的额外编码。

<details>
<summary>内核、退出、HTTP、日志关联与前后快照</summary>

```jsonl
{"event":"preflight","at":"2026-11-16T13:59:30.236Z","ts":443.112917,"group":"0::/supervisor","parent":{"memory.current":"0","memory.peak":"0","memory.events":"low 0\nhigh 0\nmax 0\noom 0\noom_kill 0\noom_group_kill 0","cgroup.procs":""}}
{"event":"snapshot.before","at":"2026-11-16T13:59:35.742Z","ts":5948.726669,"projectId":"23ddeeb3-fc2a-412d-8539-c6b2a42168c3","executionId":"744b1c16-9c93-5ef1-8cd1-1bc9e60298be","bucket":"forge-d1-get-9d62fe1f-1560-441a-8317-74797cf2aa6a","fixed":{"id":"0f1e6333-a88b-4a45-abe8-8d6c42a9693b","asset_id":"f6b3eda3-3427-46e8-bd02-4d0e56665e91","assetRevision":1},"outputs":[{"outputId":"f20325ff-755e-44fa-8ea4-3c9c111635dd","materialId":"1211ae18-8cbe-4afe-bf23-82035c700008","sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96","portId":"client-timeout","objectKey":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/1211ae18-8cbe-4afe-bf23-82035c700008"},{"outputId":"dfcd012c-495e-4fc3-b506-43f1ad1e19ea","materialId":"435162b7-f8e3-46a8-83d8-142f6886bfff","sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96","portId":"corrupt","objectKey":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/435162b7-f8e3-46a8-83d8-142f6886bfff"},{"outputId":"22f2c080-15f7-4dd9-9b19-3a195d9c9e2e","materialId":"58e835e5-622f-4653-8ded-f52874a0c9ca","sha256":"e685ab3b021fbac2f0662165b1cbc7b9878f7a835944bd1a17b6f79a8005683d","portId":"jpeg","objectKey":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/58e835e5-622f-4653-8ded-f52874a0c9ca"},{"outputId":"4b043fe6-3e65-4f73-b124-f0f3a7b02299","materialId":"a671e588-443c-4c15-883a-5aa837103c56","sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96","portId":"lost","objectKey":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/a671e588-443c-4c15-883a-5aa837103c56"},{"outputId":"1dee4f6a-dd0e-4fc8-add4-55531e5da5e9","materialId":"6c8f1ce9-deb7-42c9-b296-f501de95863b","sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96","portId":"oom-before","objectKey":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/6c8f1ce9-deb7-42c9-b296-f501de95863b"},{"outputId":"904ec7f5-5670-4702-abe1-c0898d652527","materialId":"751bf3ea-cc00-47f8-995c-38dda71723d9","sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96","portId":"oom-during","objectKey":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/751bf3ea-cc00-47f8-995c-38dda71723d9"},{"outputId":"3c8fbe7a-5cab-4173-8d23-4d448cd6a3bc","materialId":"165014be-59c8-4eb7-a2f6-fb37b952509b","sha256":"e685ab3b021fbac2f0662165b1cbc7b9878f7a835944bd1a17b6f79a8005683d","portId":"oom-recovery","objectKey":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/165014be-59c8-4eb7-a2f6-fb37b952509b"},{"outputId":"4b0bda0a-2132-4ce6-91d3-7cb1f49bd08f","materialId":"b721e9db-8b09-472b-9972-866924ef0243","sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96","portId":"oom-repeat-1","objectKey":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/b721e9db-8b09-472b-9972-866924ef0243"},{"outputId":"8a6363f3-a8d6-41fb-824b-d0dbfcb4eb53","materialId":"e393ad6e-6334-4b41-afbb-643b36b88c44","sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96","portId":"oom-repeat-2","objectKey":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/e393ad6e-6334-4b41-afbb-643b36b88c44"},{"outputId":"f7e764a4-bbce-4d08-9616-92fcc8b683bf","materialId":"fd833f1d-3018-4dab-a13c-9d83512a26ea","sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96","portId":"oom-repeat-3","objectKey":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/fd833f1d-3018-4dab-a13c-9d83512a26ea"},{"outputId":"5ac56286-a9d7-4574-b778-46bb41fdb49f","materialId":"1f288a4d-8d20-45cb-9563-d02a6f3a0440","sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96","portId":"png","objectKey":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/1f288a4d-8d20-45cb-9563-d02a6f3a0440"},{"outputId":"b52977cc-6c85-4705-a1dd-60ee26cc8a40","materialId":"8a3b562c-3c20-4849-a1f1-1b9c51ce28fb","sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96","portId":"retry","objectKey":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/8a3b562c-3c20-4849-a1f1-1b9c51ce28fb"},{"outputId":"05862939-95fe-4ee8-b261-978ab22d3c2b","materialId":"4453da40-a179-44a6-85ff-948fd63df522","sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96","portId":"timeout","objectKey":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/4453da40-a179-44a6-85ff-948fd63df522"}],"tables":{"workflow_output_slots":{"count":13,"sha256":"809ba6d64808382c115e6e3a99395eb78f55a908127a411af89b017adc010146"},"workflow_executions":{"count":1,"sha256":"8c367c6d6292a4be8f76273a9d40032f0d7611265b5d919d59d4c0f00a17e7d5"},"workflow_node_attempts":{"count":1,"sha256":"d648c82264e99db465c58579d603c257888fee9b205f762f62826c0239bf4653"},"task_runs":{"count":1,"sha256":"182e324ea6d9d287a4ce95ec62331e34a41b2cb20cf62d3374ad3ed03c9ca8b7"},"material_metadata":{"count":13,"sha256":"7c017dcf84f086572e44c7231f7d097de85a06302c1ba515ba45c464e6eac627"},"assets":{"count":2,"sha256":"97a016b10657d33954fecebc3a0b6c6c18dd62ad6f92bd2e2a1ca578cd7f5c77"},"asset_specifications":{"count":2,"sha256":"5e7e61fd35a0301dc3fd142d59339d91db05fd30b7f1c90ba98a8a586dedaaee"},"asset_versions":{"count":2,"sha256":"00f09403ae393c32e6460c8476f29cb3f9f7d0708769441ff5e93af6567650e3"},"asset_version_materials":{"count":2,"sha256":"99a75db5bd369b587d3eff0084348327ad29f36230c450407a4cb45af7475022"},"material_references":{"count":15,"sha256":"1ab387ffa6f44c61619e172a4d34f6d4a3777d00057a39f8e76149286699a38c"},"command_receipts":{"count":3,"sha256":"eff1c3b4c70dbb2e115af06b898c1457a31ee271e6012eb29e7200802d181aa0"}},"objects":[{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/1211ae18-8cbe-4afe-bf23-82035c700008","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/165014be-59c8-4eb7-a2f6-fb37b952509b","size":270,"sha256":"e685ab3b021fbac2f0662165b1cbc7b9878f7a835944bd1a17b6f79a8005683d"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/1f288a4d-8d20-45cb-9563-d02a6f3a0440","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/435162b7-f8e3-46a8-83d8-142f6886bfff","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/4453da40-a179-44a6-85ff-948fd63df522","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/58e835e5-622f-4653-8ded-f52874a0c9ca","size":270,"sha256":"e685ab3b021fbac2f0662165b1cbc7b9878f7a835944bd1a17b6f79a8005683d"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/6c8f1ce9-deb7-42c9-b296-f501de95863b","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/751bf3ea-cc00-47f8-995c-38dda71723d9","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/8a3b562c-3c20-4849-a1f1-1b9c51ce28fb","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/a671e588-443c-4c15-883a-5aa837103c56","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/b721e9db-8b09-472b-9972-866924ef0243","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/e393ad6e-6334-4b41-afbb-643b36b88c44","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/fd833f1d-3018-4dab-a13c-9d83512a26ea","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"}]}
{"event":"decoder.start","at":"2026-11-16T13:59:35.967Z","ts":6173.211003,"identity":{"protocol":"forge-media-promotion-v1","taskId":"ad933b34-6a50-40f9-838e-dd8fa2fbf00a","sourceDigest":"9e1b00a945c54f12da23b8de99f2b16a26461c8198097509e1a2fe4eeec350d9","sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96","byteLength":95,"mediaType":"image/png"},"mode":"before","pid":297,"limits":{"memory.max":"268435456","memory.swap.max":"0","memory.oom.group":"1","pids.max":"32"},"before":{"memory.current":"0","memory.peak":"0","memory.events":"low 0\nhigh 0\nmax 0\noom 0\noom_kill 0\noom_group_kill 0","cgroup.procs":""},"parentBefore":{"memory.current":"77824","memory.peak":"28577792","memory.events":"low 0\nhigh 0\nmax 0\noom 0\noom_kill 0\noom_group_kill 0","cgroup.procs":""}}
{"event":"decoder.injection","at":"2026-11-16T13:59:35.996Z","ts":6202.030003,"taskId":"ad933b34-6a50-40f9-838e-dd8fa2fbf00a","mode":"before"}
{"event":"decoder.exit","at":"2026-11-16T13:59:37.912Z","ts":8118.69492,"taskId":"ad933b34-6a50-40f9-838e-dd8fa2fbf00a","mode":"before","code":null,"signal":"SIGKILL","timedOut":false,"stderr":"inject:before\n","after":{"memory.current":"1236992","memory.peak":"268435456","memory.events":"low 0\nhigh 0\nmax 36\noom 1\noom_kill 2\noom_group_kill 1","cgroup.procs":""},"parentAfter":{"memory.current":"1273856","memory.peak":"268472320","memory.events":"low 0\nhigh 0\nmax 36\noom 1\noom_kill 2\noom_group_kill 1","cgroup.procs":""}}
{"event":"decoder.cleanup","at":"2026-11-16T13:59:37.914Z","ts":8120.650462,"taskId":"ad933b34-6a50-40f9-838e-dd8fa2fbf00a","groupRemoved":true,"parent":{"memory.current":"1273856","memory.peak":"268472320","memory.events":"low 0\nhigh 0\nmax 36\noom 1\noom_kill 2\noom_group_kill 1","cgroup.procs":""}}
{"event":"promotion.response","at":"2026-11-16T13:59:37.917Z","ts":8123.226504,"id":"oom-before","key":"9cb78d59-fcf7-4fb1-9104-f22888ee369e","requestId":"3259a857-39a8-4efd-9a30-c77e818dec2f","taskId":"ad933b34-6a50-40f9-838e-dd8fa2fbf00a","started":6130.757253,"status":503,"error":"MEDIA_WORKER_UNAVAILABLE"}
{"event":"api.worker","at":"2026-11-16T13:59:37.918Z","ts":8124.007004,"records":[{"event":"media.promotion.worker.dispatch","requestId":"3259a857-39a8-4efd-9a30-c77e818dec2f","taskId":"ad933b34-6a50-40f9-838e-dd8fa2fbf00a","status":"dispatching","errorType":null,"timestamp":"2026-11-16T13:59:35.940Z"},{"event":"media.promotion.worker.failure","requestId":"3259a857-39a8-4efd-9a30-c77e818dec2f","taskId":"ad933b34-6a50-40f9-838e-dd8fa2fbf00a","status":"failed","errorType":"MEDIA_WORKER_UNAVAILABLE","timestamp":"2026-11-16T13:59:37.915Z"}]}
{"event":"snapshot.after","at":"2026-11-16T13:59:38.090Z","ts":8295.993837,"id":"oom-before","tables":{"workflow_output_slots":{"count":13,"sha256":"809ba6d64808382c115e6e3a99395eb78f55a908127a411af89b017adc010146"},"workflow_executions":{"count":1,"sha256":"8c367c6d6292a4be8f76273a9d40032f0d7611265b5d919d59d4c0f00a17e7d5"},"workflow_node_attempts":{"count":1,"sha256":"d648c82264e99db465c58579d603c257888fee9b205f762f62826c0239bf4653"},"task_runs":{"count":1,"sha256":"182e324ea6d9d287a4ce95ec62331e34a41b2cb20cf62d3374ad3ed03c9ca8b7"},"material_metadata":{"count":13,"sha256":"7c017dcf84f086572e44c7231f7d097de85a06302c1ba515ba45c464e6eac627"},"assets":{"count":2,"sha256":"97a016b10657d33954fecebc3a0b6c6c18dd62ad6f92bd2e2a1ca578cd7f5c77"},"asset_specifications":{"count":2,"sha256":"5e7e61fd35a0301dc3fd142d59339d91db05fd30b7f1c90ba98a8a586dedaaee"},"asset_versions":{"count":2,"sha256":"00f09403ae393c32e6460c8476f29cb3f9f7d0708769441ff5e93af6567650e3"},"asset_version_materials":{"count":2,"sha256":"99a75db5bd369b587d3eff0084348327ad29f36230c450407a4cb45af7475022"},"material_references":{"count":15,"sha256":"1ab387ffa6f44c61619e172a4d34f6d4a3777d00057a39f8e76149286699a38c"},"command_receipts":{"count":3,"sha256":"eff1c3b4c70dbb2e115af06b898c1457a31ee271e6012eb29e7200802d181aa0"}},"objects":[{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/1211ae18-8cbe-4afe-bf23-82035c700008","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/165014be-59c8-4eb7-a2f6-fb37b952509b","size":270,"sha256":"e685ab3b021fbac2f0662165b1cbc7b9878f7a835944bd1a17b6f79a8005683d"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/1f288a4d-8d20-45cb-9563-d02a6f3a0440","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/435162b7-f8e3-46a8-83d8-142f6886bfff","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/4453da40-a179-44a6-85ff-948fd63df522","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/58e835e5-622f-4653-8ded-f52874a0c9ca","size":270,"sha256":"e685ab3b021fbac2f0662165b1cbc7b9878f7a835944bd1a17b6f79a8005683d"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/6c8f1ce9-deb7-42c9-b296-f501de95863b","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/751bf3ea-cc00-47f8-995c-38dda71723d9","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/8a3b562c-3c20-4849-a1f1-1b9c51ce28fb","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/a671e588-443c-4c15-883a-5aa837103c56","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/b721e9db-8b09-472b-9972-866924ef0243","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/e393ad6e-6334-4b41-afbb-643b36b88c44","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/fd833f1d-3018-4dab-a13c-9d83512a26ea","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"}]}
{"event":"decoder.start","at":"2026-11-16T13:59:38.137Z","ts":8343.00617,"identity":{"protocol":"forge-media-promotion-v1","taskId":"c63932aa-9bb4-4d1a-b679-1e9001f8e0da","sourceDigest":"79c155e67090f2525195e54beaa5e578f842991cc2eeac7704f0bcd941512515","sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96","byteLength":95,"mediaType":"image/png"},"mode":"during","pid":306,"limits":{"memory.max":"268435456","memory.swap.max":"0","memory.oom.group":"1","pids.max":"32"},"before":{"memory.current":"0","memory.peak":"0","memory.events":"low 0\nhigh 0\nmax 0\noom 0\noom_kill 0\noom_group_kill 0","cgroup.procs":""},"parentBefore":{"memory.current":"69632","memory.peak":"268472320","memory.events":"low 0\nhigh 0\nmax 36\noom 1\noom_kill 2\noom_group_kill 1","cgroup.procs":""}}
{"event":"decoder.injection","at":"2026-11-16T13:59:38.237Z","ts":8443.451212,"taskId":"c63932aa-9bb4-4d1a-b679-1e9001f8e0da","mode":"during"}
{"event":"decoder.exit","at":"2026-11-16T13:59:39.048Z","ts":9253.957212,"taskId":"c63932aa-9bb4-4d1a-b679-1e9001f8e0da","mode":"during","code":null,"signal":"SIGKILL","timedOut":false,"stderr":"inject:during\n","after":{"memory.current":"1380352","memory.peak":"268435456","memory.events":"low 0\nhigh 0\nmax 36\noom 1\noom_kill 2\noom_group_kill 1","cgroup.procs":""},"parentAfter":{"memory.current":"1433600","memory.peak":"268488704","memory.events":"low 0\nhigh 0\nmax 72\noom 2\noom_kill 4\noom_group_kill 2","cgroup.procs":""}}
{"event":"decoder.cleanup","at":"2026-11-16T13:59:39.049Z","ts":9255.759629,"taskId":"c63932aa-9bb4-4d1a-b679-1e9001f8e0da","groupRemoved":true,"parent":{"memory.current":"1368064","memory.peak":"268488704","memory.events":"low 0\nhigh 0\nmax 72\noom 2\noom_kill 4\noom_group_kill 2","cgroup.procs":""}}
{"event":"promotion.response","at":"2026-11-16T13:59:39.051Z","ts":9257.503754,"id":"oom-during","key":"adf65801-c7e9-444a-aa91-2de8b889135a","requestId":"bfc1c119-8c69-4796-bc43-35cd78177ebf","taskId":"c63932aa-9bb4-4d1a-b679-1e9001f8e0da","started":8296.056587,"status":503,"error":"MEDIA_WORKER_UNAVAILABLE"}
{"event":"api.worker","at":"2026-11-16T13:59:39.052Z","ts":9257.952004,"records":[{"event":"media.promotion.worker.dispatch","requestId":"bfc1c119-8c69-4796-bc43-35cd78177ebf","taskId":"c63932aa-9bb4-4d1a-b679-1e9001f8e0da","status":"dispatching","errorType":null,"timestamp":"2026-11-16T13:59:38.112Z"},{"event":"media.promotion.worker.failure","requestId":"bfc1c119-8c69-4796-bc43-35cd78177ebf","taskId":"c63932aa-9bb4-4d1a-b679-1e9001f8e0da","status":"failed","errorType":"MEDIA_WORKER_UNAVAILABLE","timestamp":"2026-11-16T13:59:39.050Z"}]}
{"event":"snapshot.after","at":"2026-11-16T13:59:39.210Z","ts":9416.203629,"id":"oom-during","tables":{"workflow_output_slots":{"count":13,"sha256":"809ba6d64808382c115e6e3a99395eb78f55a908127a411af89b017adc010146"},"workflow_executions":{"count":1,"sha256":"8c367c6d6292a4be8f76273a9d40032f0d7611265b5d919d59d4c0f00a17e7d5"},"workflow_node_attempts":{"count":1,"sha256":"d648c82264e99db465c58579d603c257888fee9b205f762f62826c0239bf4653"},"task_runs":{"count":1,"sha256":"182e324ea6d9d287a4ce95ec62331e34a41b2cb20cf62d3374ad3ed03c9ca8b7"},"material_metadata":{"count":13,"sha256":"7c017dcf84f086572e44c7231f7d097de85a06302c1ba515ba45c464e6eac627"},"assets":{"count":2,"sha256":"97a016b10657d33954fecebc3a0b6c6c18dd62ad6f92bd2e2a1ca578cd7f5c77"},"asset_specifications":{"count":2,"sha256":"5e7e61fd35a0301dc3fd142d59339d91db05fd30b7f1c90ba98a8a586dedaaee"},"asset_versions":{"count":2,"sha256":"00f09403ae393c32e6460c8476f29cb3f9f7d0708769441ff5e93af6567650e3"},"asset_version_materials":{"count":2,"sha256":"99a75db5bd369b587d3eff0084348327ad29f36230c450407a4cb45af7475022"},"material_references":{"count":15,"sha256":"1ab387ffa6f44c61619e172a4d34f6d4a3777d00057a39f8e76149286699a38c"},"command_receipts":{"count":3,"sha256":"eff1c3b4c70dbb2e115af06b898c1457a31ee271e6012eb29e7200802d181aa0"}},"objects":[{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/1211ae18-8cbe-4afe-bf23-82035c700008","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/165014be-59c8-4eb7-a2f6-fb37b952509b","size":270,"sha256":"e685ab3b021fbac2f0662165b1cbc7b9878f7a835944bd1a17b6f79a8005683d"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/1f288a4d-8d20-45cb-9563-d02a6f3a0440","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/435162b7-f8e3-46a8-83d8-142f6886bfff","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/4453da40-a179-44a6-85ff-948fd63df522","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/58e835e5-622f-4653-8ded-f52874a0c9ca","size":270,"sha256":"e685ab3b021fbac2f0662165b1cbc7b9878f7a835944bd1a17b6f79a8005683d"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/6c8f1ce9-deb7-42c9-b296-f501de95863b","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/751bf3ea-cc00-47f8-995c-38dda71723d9","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/8a3b562c-3c20-4849-a1f1-1b9c51ce28fb","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/a671e588-443c-4c15-883a-5aa837103c56","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/b721e9db-8b09-472b-9972-866924ef0243","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/e393ad6e-6334-4b41-afbb-643b36b88c44","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/fd833f1d-3018-4dab-a13c-9d83512a26ea","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"}]}
{"event":"decoder.start","at":"2026-11-16T13:59:39.250Z","ts":9456.228254,"identity":{"protocol":"forge-media-promotion-v1","taskId":"c976c18a-0e0e-44b7-aa47-773d45a4ced7","sourceDigest":"23a91b91600349549607b48112a47c9256d20199ab667b919a8e1fc7c381b736","sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96","byteLength":95,"mediaType":"image/png"},"mode":"during","pid":318,"limits":{"memory.max":"268435456","memory.swap.max":"0","memory.oom.group":"1","pids.max":"32"},"before":{"memory.current":"0","memory.peak":"0","memory.events":"low 0\nhigh 0\nmax 0\noom 0\noom_kill 0\noom_group_kill 0","cgroup.procs":""},"parentBefore":{"memory.current":"81920","memory.peak":"268488704","memory.events":"low 0\nhigh 0\nmax 72\noom 2\noom_kill 4\noom_group_kill 2","cgroup.procs":""}}
{"event":"decoder.injection","at":"2026-11-16T13:59:39.346Z","ts":9552.775713,"taskId":"c976c18a-0e0e-44b7-aa47-773d45a4ced7","mode":"during"}
{"event":"decoder.exit","at":"2026-11-16T13:59:39.896Z","ts":10101.955046,"taskId":"c976c18a-0e0e-44b7-aa47-773d45a4ced7","mode":"during","code":null,"signal":"SIGKILL","timedOut":false,"stderr":"inject:during\n","after":{"memory.current":"1495040","memory.peak":"268435456","memory.events":"low 0\nhigh 0\nmax 36\noom 1\noom_kill 2\noom_group_kill 1","cgroup.procs":""},"parentAfter":{"memory.current":"1433600","memory.peak":"268517376","memory.events":"low 0\nhigh 0\nmax 108\noom 3\noom_kill 6\noom_group_kill 3","cgroup.procs":""}}
{"event":"decoder.cleanup","at":"2026-11-16T13:59:39.899Z","ts":10104.852713,"taskId":"c976c18a-0e0e-44b7-aa47-773d45a4ced7","groupRemoved":true,"parent":{"memory.current":"1413120","memory.peak":"268517376","memory.events":"low 0\nhigh 0\nmax 108\noom 3\noom_kill 6\noom_group_kill 3","cgroup.procs":""}}
{"event":"promotion.response","at":"2026-11-16T13:59:39.900Z","ts":10106.465463,"id":"oom-repeat-1","key":"08ef8ca1-4477-4ba5-bd87-6b98efd3ebcb","requestId":"eeffe5b2-509e-4b0b-a254-32cd11ee854e","taskId":"c976c18a-0e0e-44b7-aa47-773d45a4ced7","started":9416.283712,"status":503,"error":"MEDIA_WORKER_UNAVAILABLE"}
{"event":"api.worker","at":"2026-11-16T13:59:39.901Z","ts":10106.987421,"records":[{"event":"media.promotion.worker.dispatch","requestId":"eeffe5b2-509e-4b0b-a254-32cd11ee854e","taskId":"c976c18a-0e0e-44b7-aa47-773d45a4ced7","status":"dispatching","errorType":null,"timestamp":"2026-11-16T13:59:39.222Z"},{"event":"media.promotion.worker.failure","requestId":"eeffe5b2-509e-4b0b-a254-32cd11ee854e","taskId":"c976c18a-0e0e-44b7-aa47-773d45a4ced7","status":"failed","errorType":"MEDIA_WORKER_UNAVAILABLE","timestamp":"2026-11-16T13:59:39.899Z"}]}
{"event":"snapshot.after","at":"2026-11-16T13:59:40.054Z","ts":10260.344505,"id":"oom-repeat-1","tables":{"workflow_output_slots":{"count":13,"sha256":"809ba6d64808382c115e6e3a99395eb78f55a908127a411af89b017adc010146"},"workflow_executions":{"count":1,"sha256":"8c367c6d6292a4be8f76273a9d40032f0d7611265b5d919d59d4c0f00a17e7d5"},"workflow_node_attempts":{"count":1,"sha256":"d648c82264e99db465c58579d603c257888fee9b205f762f62826c0239bf4653"},"task_runs":{"count":1,"sha256":"182e324ea6d9d287a4ce95ec62331e34a41b2cb20cf62d3374ad3ed03c9ca8b7"},"material_metadata":{"count":13,"sha256":"7c017dcf84f086572e44c7231f7d097de85a06302c1ba515ba45c464e6eac627"},"assets":{"count":2,"sha256":"97a016b10657d33954fecebc3a0b6c6c18dd62ad6f92bd2e2a1ca578cd7f5c77"},"asset_specifications":{"count":2,"sha256":"5e7e61fd35a0301dc3fd142d59339d91db05fd30b7f1c90ba98a8a586dedaaee"},"asset_versions":{"count":2,"sha256":"00f09403ae393c32e6460c8476f29cb3f9f7d0708769441ff5e93af6567650e3"},"asset_version_materials":{"count":2,"sha256":"99a75db5bd369b587d3eff0084348327ad29f36230c450407a4cb45af7475022"},"material_references":{"count":15,"sha256":"1ab387ffa6f44c61619e172a4d34f6d4a3777d00057a39f8e76149286699a38c"},"command_receipts":{"count":3,"sha256":"eff1c3b4c70dbb2e115af06b898c1457a31ee271e6012eb29e7200802d181aa0"}},"objects":[{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/1211ae18-8cbe-4afe-bf23-82035c700008","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/165014be-59c8-4eb7-a2f6-fb37b952509b","size":270,"sha256":"e685ab3b021fbac2f0662165b1cbc7b9878f7a835944bd1a17b6f79a8005683d"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/1f288a4d-8d20-45cb-9563-d02a6f3a0440","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/435162b7-f8e3-46a8-83d8-142f6886bfff","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/4453da40-a179-44a6-85ff-948fd63df522","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/58e835e5-622f-4653-8ded-f52874a0c9ca","size":270,"sha256":"e685ab3b021fbac2f0662165b1cbc7b9878f7a835944bd1a17b6f79a8005683d"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/6c8f1ce9-deb7-42c9-b296-f501de95863b","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/751bf3ea-cc00-47f8-995c-38dda71723d9","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/8a3b562c-3c20-4849-a1f1-1b9c51ce28fb","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/a671e588-443c-4c15-883a-5aa837103c56","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/b721e9db-8b09-472b-9972-866924ef0243","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/e393ad6e-6334-4b41-afbb-643b36b88c44","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/fd833f1d-3018-4dab-a13c-9d83512a26ea","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"}]}
{"event":"decoder.start","at":"2026-11-16T13:59:40.087Z","ts":10293.22438,"identity":{"protocol":"forge-media-promotion-v1","taskId":"ebd5556a-67ed-45dc-bca8-7c46b2fde910","sourceDigest":"c4dd025b846229cf1d114e9401421df387384e21f45d152e987c0499b0a73130","sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96","byteLength":95,"mediaType":"image/png"},"mode":"during","pid":330,"limits":{"memory.max":"268435456","memory.swap.max":"0","memory.oom.group":"1","pids.max":"32"},"before":{"memory.current":"0","memory.peak":"0","memory.events":"low 0\nhigh 0\nmax 0\noom 0\noom_kill 0\noom_group_kill 0","cgroup.procs":""},"parentBefore":{"memory.current":"86016","memory.peak":"268517376","memory.events":"low 0\nhigh 0\nmax 108\noom 3\noom_kill 6\noom_group_kill 3","cgroup.procs":""}}
{"event":"decoder.injection","at":"2026-11-16T13:59:40.166Z","ts":10372.288963,"taskId":"ebd5556a-67ed-45dc-bca8-7c46b2fde910","mode":"during"}
{"event":"decoder.exit","at":"2026-11-16T13:59:40.557Z","ts":10762.862838,"taskId":"ebd5556a-67ed-45dc-bca8-7c46b2fde910","mode":"during","code":null,"signal":"SIGKILL","timedOut":false,"stderr":"inject:during\n","after":{"memory.current":"1531904","memory.peak":"268435456","memory.events":"low 0\nhigh 0\nmax 36\noom 1\noom_kill 2\noom_group_kill 1","cgroup.procs":""},"parentAfter":{"memory.current":"1613824","memory.peak":"268521472","memory.events":"low 0\nhigh 0\nmax 144\noom 4\noom_kill 8\noom_group_kill 4","cgroup.procs":""}}
{"event":"decoder.cleanup","at":"2026-11-16T13:59:40.561Z","ts":10767.84688,"taskId":"ebd5556a-67ed-45dc-bca8-7c46b2fde910","groupRemoved":true,"parent":{"memory.current":"1613824","memory.peak":"268521472","memory.events":"low 0\nhigh 0\nmax 144\noom 4\noom_kill 8\noom_group_kill 4","cgroup.procs":""}}
{"event":"promotion.response","at":"2026-11-16T13:59:40.563Z","ts":10769.552588,"id":"oom-repeat-2","key":"45a8c6c4-d1d6-456e-bced-ba9814749a40","requestId":"004263a3-69d6-4e3b-9bb2-e1b13328208c","taskId":"ebd5556a-67ed-45dc-bca8-7c46b2fde910","started":10260.410463,"status":503,"error":"MEDIA_WORKER_UNAVAILABLE"}
{"event":"api.worker","at":"2026-11-16T13:59:40.564Z","ts":10770.176421,"records":[{"event":"media.promotion.worker.dispatch","requestId":"004263a3-69d6-4e3b-9bb2-e1b13328208c","taskId":"ebd5556a-67ed-45dc-bca8-7c46b2fde910","status":"dispatching","errorType":null,"timestamp":"2026-11-16T13:59:40.064Z"},{"event":"media.promotion.worker.failure","requestId":"004263a3-69d6-4e3b-9bb2-e1b13328208c","taskId":"ebd5556a-67ed-45dc-bca8-7c46b2fde910","status":"failed","errorType":"MEDIA_WORKER_UNAVAILABLE","timestamp":"2026-11-16T13:59:40.562Z"}]}
{"event":"snapshot.after","at":"2026-11-16T13:59:40.716Z","ts":10922.749755,"id":"oom-repeat-2","tables":{"workflow_output_slots":{"count":13,"sha256":"809ba6d64808382c115e6e3a99395eb78f55a908127a411af89b017adc010146"},"workflow_executions":{"count":1,"sha256":"8c367c6d6292a4be8f76273a9d40032f0d7611265b5d919d59d4c0f00a17e7d5"},"workflow_node_attempts":{"count":1,"sha256":"d648c82264e99db465c58579d603c257888fee9b205f762f62826c0239bf4653"},"task_runs":{"count":1,"sha256":"182e324ea6d9d287a4ce95ec62331e34a41b2cb20cf62d3374ad3ed03c9ca8b7"},"material_metadata":{"count":13,"sha256":"7c017dcf84f086572e44c7231f7d097de85a06302c1ba515ba45c464e6eac627"},"assets":{"count":2,"sha256":"97a016b10657d33954fecebc3a0b6c6c18dd62ad6f92bd2e2a1ca578cd7f5c77"},"asset_specifications":{"count":2,"sha256":"5e7e61fd35a0301dc3fd142d59339d91db05fd30b7f1c90ba98a8a586dedaaee"},"asset_versions":{"count":2,"sha256":"00f09403ae393c32e6460c8476f29cb3f9f7d0708769441ff5e93af6567650e3"},"asset_version_materials":{"count":2,"sha256":"99a75db5bd369b587d3eff0084348327ad29f36230c450407a4cb45af7475022"},"material_references":{"count":15,"sha256":"1ab387ffa6f44c61619e172a4d34f6d4a3777d00057a39f8e76149286699a38c"},"command_receipts":{"count":3,"sha256":"eff1c3b4c70dbb2e115af06b898c1457a31ee271e6012eb29e7200802d181aa0"}},"objects":[{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/1211ae18-8cbe-4afe-bf23-82035c700008","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/165014be-59c8-4eb7-a2f6-fb37b952509b","size":270,"sha256":"e685ab3b021fbac2f0662165b1cbc7b9878f7a835944bd1a17b6f79a8005683d"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/1f288a4d-8d20-45cb-9563-d02a6f3a0440","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/435162b7-f8e3-46a8-83d8-142f6886bfff","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/4453da40-a179-44a6-85ff-948fd63df522","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/58e835e5-622f-4653-8ded-f52874a0c9ca","size":270,"sha256":"e685ab3b021fbac2f0662165b1cbc7b9878f7a835944bd1a17b6f79a8005683d"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/6c8f1ce9-deb7-42c9-b296-f501de95863b","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/751bf3ea-cc00-47f8-995c-38dda71723d9","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/8a3b562c-3c20-4849-a1f1-1b9c51ce28fb","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/a671e588-443c-4c15-883a-5aa837103c56","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/b721e9db-8b09-472b-9972-866924ef0243","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/e393ad6e-6334-4b41-afbb-643b36b88c44","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/fd833f1d-3018-4dab-a13c-9d83512a26ea","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"}]}
{"event":"decoder.start","at":"2026-11-16T13:59:40.749Z","ts":10955.203047,"identity":{"protocol":"forge-media-promotion-v1","taskId":"bf200441-edac-4b1c-b64d-d488922f6c46","sourceDigest":"e600f1c7666076165ca31442f0462c2d570376f14651e43e6a6f3684abfcc830","sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96","byteLength":95,"mediaType":"image/png"},"mode":"during","pid":342,"limits":{"memory.max":"268435456","memory.swap.max":"0","memory.oom.group":"1","pids.max":"32"},"before":{"memory.current":"0","memory.peak":"0","memory.events":"low 0\nhigh 0\nmax 0\noom 0\noom_kill 0\noom_group_kill 0","cgroup.procs":""},"parentBefore":{"memory.current":"114688","memory.peak":"268521472","memory.events":"low 0\nhigh 0\nmax 144\noom 4\noom_kill 8\noom_group_kill 4","cgroup.procs":""}}
{"event":"decoder.injection","at":"2026-11-16T13:59:40.851Z","ts":11057.46713,"taskId":"bf200441-edac-4b1c-b64d-d488922f6c46","mode":"during"}
{"event":"decoder.exit","at":"2026-11-16T13:59:40.954Z","ts":11160.233172,"taskId":"bf200441-edac-4b1c-b64d-d488922f6c46","mode":"during","code":null,"signal":"SIGKILL","timedOut":false,"stderr":"inject:during\n","after":{"memory.current":"1527808","memory.peak":"268435456","memory.events":"low 0\nhigh 0\nmax 36\noom 1\noom_kill 2\noom_group_kill 1","cgroup.procs":""},"parentAfter":{"memory.current":"1642496","memory.peak":"268550144","memory.events":"low 0\nhigh 0\nmax 180\noom 5\noom_kill 10\noom_group_kill 5","cgroup.procs":""}}
{"event":"decoder.cleanup","at":"2026-11-16T13:59:40.955Z","ts":11161.427047,"taskId":"bf200441-edac-4b1c-b64d-d488922f6c46","groupRemoved":true,"parent":{"memory.current":"1642496","memory.peak":"268550144","memory.events":"low 0\nhigh 0\nmax 180\noom 5\noom_kill 10\noom_group_kill 5","cgroup.procs":""}}
{"event":"promotion.response","at":"2026-11-16T13:59:40.957Z","ts":11162.817755,"id":"oom-repeat-3","key":"db1ca0e9-501f-4b44-8073-eedf5e10e6b9","requestId":"42c700c1-cd9a-4c31-8d00-b8caaf0de296","taskId":"bf200441-edac-4b1c-b64d-d488922f6c46","started":10922.807088,"status":503,"error":"MEDIA_WORKER_UNAVAILABLE"}
{"event":"api.worker","at":"2026-11-16T13:59:40.957Z","ts":11163.246838,"records":[{"event":"media.promotion.worker.dispatch","requestId":"42c700c1-cd9a-4c31-8d00-b8caaf0de296","taskId":"bf200441-edac-4b1c-b64d-d488922f6c46","status":"dispatching","errorType":null,"timestamp":"2026-11-16T13:59:40.726Z"},{"event":"media.promotion.worker.failure","requestId":"42c700c1-cd9a-4c31-8d00-b8caaf0de296","taskId":"bf200441-edac-4b1c-b64d-d488922f6c46","status":"failed","errorType":"MEDIA_WORKER_UNAVAILABLE","timestamp":"2026-11-16T13:59:40.955Z"}]}
{"event":"snapshot.after","at":"2026-11-16T13:59:41.110Z","ts":11316.508005,"id":"oom-repeat-3","tables":{"workflow_output_slots":{"count":13,"sha256":"809ba6d64808382c115e6e3a99395eb78f55a908127a411af89b017adc010146"},"workflow_executions":{"count":1,"sha256":"8c367c6d6292a4be8f76273a9d40032f0d7611265b5d919d59d4c0f00a17e7d5"},"workflow_node_attempts":{"count":1,"sha256":"d648c82264e99db465c58579d603c257888fee9b205f762f62826c0239bf4653"},"task_runs":{"count":1,"sha256":"182e324ea6d9d287a4ce95ec62331e34a41b2cb20cf62d3374ad3ed03c9ca8b7"},"material_metadata":{"count":13,"sha256":"7c017dcf84f086572e44c7231f7d097de85a06302c1ba515ba45c464e6eac627"},"assets":{"count":2,"sha256":"97a016b10657d33954fecebc3a0b6c6c18dd62ad6f92bd2e2a1ca578cd7f5c77"},"asset_specifications":{"count":2,"sha256":"5e7e61fd35a0301dc3fd142d59339d91db05fd30b7f1c90ba98a8a586dedaaee"},"asset_versions":{"count":2,"sha256":"00f09403ae393c32e6460c8476f29cb3f9f7d0708769441ff5e93af6567650e3"},"asset_version_materials":{"count":2,"sha256":"99a75db5bd369b587d3eff0084348327ad29f36230c450407a4cb45af7475022"},"material_references":{"count":15,"sha256":"1ab387ffa6f44c61619e172a4d34f6d4a3777d00057a39f8e76149286699a38c"},"command_receipts":{"count":3,"sha256":"eff1c3b4c70dbb2e115af06b898c1457a31ee271e6012eb29e7200802d181aa0"}},"objects":[{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/1211ae18-8cbe-4afe-bf23-82035c700008","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/165014be-59c8-4eb7-a2f6-fb37b952509b","size":270,"sha256":"e685ab3b021fbac2f0662165b1cbc7b9878f7a835944bd1a17b6f79a8005683d"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/1f288a4d-8d20-45cb-9563-d02a6f3a0440","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/435162b7-f8e3-46a8-83d8-142f6886bfff","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/4453da40-a179-44a6-85ff-948fd63df522","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/58e835e5-622f-4653-8ded-f52874a0c9ca","size":270,"sha256":"e685ab3b021fbac2f0662165b1cbc7b9878f7a835944bd1a17b6f79a8005683d"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/6c8f1ce9-deb7-42c9-b296-f501de95863b","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/751bf3ea-cc00-47f8-995c-38dda71723d9","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/8a3b562c-3c20-4849-a1f1-1b9c51ce28fb","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/a671e588-443c-4c15-883a-5aa837103c56","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/b721e9db-8b09-472b-9972-866924ef0243","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/e393ad6e-6334-4b41-afbb-643b36b88c44","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/fd833f1d-3018-4dab-a13c-9d83512a26ea","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"}]}
{"event":"decoder.start","at":"2026-11-16T13:59:41.139Z","ts":11345.150005,"identity":{"protocol":"forge-media-promotion-v1","taskId":"2d0ec735-2bc2-443c-8136-c7de7eddced5","sourceDigest":"878a19da2e9c1d53e447efd987f6fcb0dd061aa7b1fd29cbc05a35d0f38d491a","sha256":"e685ab3b021fbac2f0662165b1cbc7b9878f7a835944bd1a17b6f79a8005683d","byteLength":270,"mediaType":"image/jpeg"},"mode":null,"pid":354,"limits":{"memory.max":"268435456","memory.swap.max":"0","memory.oom.group":"1","pids.max":"32"},"before":{"memory.current":"0","memory.peak":"0","memory.events":"low 0\nhigh 0\nmax 0\noom 0\noom_kill 0\noom_group_kill 0","cgroup.procs":""},"parentBefore":{"memory.current":"118784","memory.peak":"268550144","memory.events":"low 0\nhigh 0\nmax 180\noom 5\noom_kill 10\noom_group_kill 5","cgroup.procs":""}}
{"event":"decoder.exit","at":"2026-11-16T13:59:41.216Z","ts":11422.540547,"taskId":"2d0ec735-2bc2-443c-8136-c7de7eddced5","mode":null,"code":0,"signal":null,"timedOut":false,"stderr":"","after":{"memory.current":"1159168","memory.peak":"28184576","memory.events":"low 0\nhigh 0\nmax 0\noom 0\noom_kill 0\noom_group_kill 0","cgroup.procs":""},"parentAfter":{"memory.current":"1273856","memory.peak":"268550144","memory.events":"low 0\nhigh 0\nmax 180\noom 5\noom_kill 10\noom_group_kill 5","cgroup.procs":""}}
{"event":"decoder.cleanup","at":"2026-11-16T13:59:41.218Z","ts":11423.940963,"taskId":"2d0ec735-2bc2-443c-8136-c7de7eddced5","groupRemoved":true,"parent":{"memory.current":"1273856","memory.peak":"268550144","memory.events":"low 0\nhigh 0\nmax 180\noom 5\noom_kill 10\noom_group_kill 5","cgroup.procs":""}}
{"event":"promotion.recovery","at":"2026-11-16T13:59:41.543Z","ts":11749.569505,"requestId":"980e990b-f378-4a62-a81b-ca2616bfc438","taskId":"2d0ec735-2bc2-443c-8136-c7de7eddced5","started":11316.570255,"status":201,"versionId":"451883ea-0be6-47d5-ba60-a7936d60bfa1","receiptId":"21abc769-9079-4d18-a53e-5277a69e924b","modelCalls":0,"tables":{"workflow_output_slots":{"count":13,"sha256":"809ba6d64808382c115e6e3a99395eb78f55a908127a411af89b017adc010146"},"workflow_executions":{"count":1,"sha256":"8c367c6d6292a4be8f76273a9d40032f0d7611265b5d919d59d4c0f00a17e7d5"},"workflow_node_attempts":{"count":1,"sha256":"d648c82264e99db465c58579d603c257888fee9b205f762f62826c0239bf4653"},"task_runs":{"count":1,"sha256":"182e324ea6d9d287a4ce95ec62331e34a41b2cb20cf62d3374ad3ed03c9ca8b7"},"material_metadata":{"count":13,"sha256":"7c017dcf84f086572e44c7231f7d097de85a06302c1ba515ba45c464e6eac627"},"assets":{"count":3,"sha256":"34fd21ce5a2e94631d2cbeceb9b9770e83c3e89d270c00af3e8162306f25d768"},"asset_specifications":{"count":3,"sha256":"02c1fcbfcae642568104387a96f1c9d6a0f1a8ef970cbdd2550e8447f5c3c5ff"},"asset_versions":{"count":3,"sha256":"795a63cff332dd02ec00031cfbe4abf2cb274cdd51587cb8bf476d198799291f"},"asset_version_materials":{"count":3,"sha256":"e50b9e1f812408674cbf8628e7441e2ee6347aabfea359c2697a79ff28784101"},"material_references":{"count":16,"sha256":"2c8b406a88669e2ff09f2079f4a4bb70e7133894a2fe6513ad91bd25c25c8f4b"},"command_receipts":{"count":4,"sha256":"fa4bef7da3c48b844478cbc93b5e6d87962bbfb6f6b34217098471b09b18e125"}},"objects":[{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/1211ae18-8cbe-4afe-bf23-82035c700008","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/165014be-59c8-4eb7-a2f6-fb37b952509b","size":270,"sha256":"e685ab3b021fbac2f0662165b1cbc7b9878f7a835944bd1a17b6f79a8005683d"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/1f288a4d-8d20-45cb-9563-d02a6f3a0440","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/435162b7-f8e3-46a8-83d8-142f6886bfff","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/4453da40-a179-44a6-85ff-948fd63df522","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/58e835e5-622f-4653-8ded-f52874a0c9ca","size":270,"sha256":"e685ab3b021fbac2f0662165b1cbc7b9878f7a835944bd1a17b6f79a8005683d"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/6c8f1ce9-deb7-42c9-b296-f501de95863b","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/751bf3ea-cc00-47f8-995c-38dda71723d9","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/8a3b562c-3c20-4849-a1f1-1b9c51ce28fb","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/a671e588-443c-4c15-883a-5aa837103c56","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/b721e9db-8b09-472b-9972-866924ef0243","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/e393ad6e-6334-4b41-afbb-643b36b88c44","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"},{"key":"projects/23ddeeb3-fc2a-412d-8539-c6b2a42168c3/workflow/fd833f1d-3018-4dab-a13c-9d83512a26ea","size":95,"sha256":"a1e3ce063d965f4f4f4ed54a96f9828dd774926dd019dab30bd71f04fb7bed96"}]}
```

</details>

<details>
<summary>全部探针样本</summary>

同一 API PID 269。探针完成时间为 start + duration。

```tsv
channel	start_ms	duration_ms	status	rss_kib
db	5950.155	0.797	1	136912
health	5949.015	3.705	200	136916
outputs	5949.391	13.68	200	136972
db	5983.48	1.036	1	137016
fixedVersion	5949.713	38.276	200	137308
health	5983.774	4.514	200	137308
outputs	5995.425	14.388	200	137308
db	6015.655	0.838	1	137308
health	6019.405	3.535	200	137308
fixedVersion	6018.939	17.648	200	137320
db	6050.436	0.606	1	137320
outputs	6041.373	11.856	200	137320
health	6056.357	0.961	200	137320
fixedVersion	6068.379	7.425	200	137320
db	6084.439	0.552	1	137320
health	6088.505	1.987	200	137332
outputs	6084.638	8.368	200	137396
fixedVersion	6107.554	5.897	200	137396
db	6116.582	0.499	1	137396
health	6122.808	0.833	200	137396
outputs	6123.716	8.106	200	137408
db	6147.329	0.463	1	137464
fixedVersion	6145.434	8.838	200	137464
health	6154.396	0.719	200	137464
outputs	6164.289	5.91	200	137476
db	6179.939	0.443	1	137476
health	6187.281	2.044	200	137540
fixedVersion	6186.771	8.371	200	137628
outputs	6202.177	6.515	200	137852
db	6211.679	0.466	1	137852
health	6222.434	0.846	200	137872
fixedVersion	6226.805	5.801	200	138012
db	6243.404	0.692	1	138068
outputs	6241.321	10.461	200	138240
health	6254.487	1.25	200	138260
db	6276.148	0.569	1	138296
fixedVersion	6263.669	20.718	200	138408
health	6287.478	0.765	200	138488
outputs	6283.42	7.783	200	138640
db	6308.736	1.084	1	138640
health	6319.35	53.079	200	138828
db	6372.04	1.051	1	138828
fixedVersion	6317.219	55.565	200	138836
outputs	6371.138	8.91	200	139032
db	6405.748	0.406	1	139072
health	6405.448	1.292	200	139072
fixedVersion	6405.903	7.484	200	139204
outputs	6413.534	10.121	200	139408
db	6437.738	1.185	1	139428
health	6438.169	1.888	200	139428
fixedVersion	6445.508	16.624	200	139596
db	6472.018	0.582	1	139604
health	6472.253	4.778	200	139620
outputs	6456.322	33.071	200	139804
fixedVersion	6493.456	6.228	200	139936
db	6503.738	0.366	1	139936
health	6508.5	1.542	200	139956
db	6537.317	0.563	1	140884
health	6541.78	10.165	200	141024
db	6569.541	0.613	1	141028
outputs	6521.1	49.867	200	141028
fixedVersion	6531.878	43.213	200	141028
health	6583.769	0.844	200	141028
db	6605.006	0.725	1	141028
health	6616.043	0.807	200	141028
fixedVersion	6605.878	13.913	200	141028
db	6637.586	0.443	1	141028
outputs	6605.272	38.305	200	141028
health	6647.488	0.817	200	141028
fixedVersion	6655.841	9.307	200	141028
db	6669.36	0.454	1	141028
health	6679.404	0.753	200	141028
outputs	6675.332	11.232	200	141028
db	6701.702	0.447	1	141036
fixedVersion	6696.769	9.38	200	141036
health	6711.994	0.622	200	141036
outputs	6718.304	6.697	200	141036
db	6733.719	0.344	1	141036
fixedVersion	6737.775	6.372	200	141036
health	6743.651	1.134	200	141036
db	6765.475	0.394	1	141036
outputs	6756.538	13.483	200	141036
health	6776.659	0.832	200	141036
fixedVersion	6776.411	8.58	200	141036
db	6799.512	0.542	1	141036
outputs	6800.287	7.058	200	141036
health	6807.469	0.697	200	141036
fixedVersion	6818.168	6.496	200	141036
db	6831.478	0.907	1	141036
health	6840.998	1.382	200	141036
db	6864.503	0.369	1	141036
health	6873.585	0.989	200	141036
outputs	6840.596	35.957	200	141036
fixedVersion	6856.585	24.631	200	141036
db	6896.477	0.621	1	141036
health	6907.319	3.64	200	141036
outputs	6907.638	9.2	200	141036
fixedVersion	6911.323	11.534	200	141036
db	6928.322	0.53	1	141036
health	6945.518	0.979	200	141036
outputs	6948.523	8.984	200	141044
fixedVersion	6954.605	16.594	200	141044
db	6970.516	0.92	1	141044
health	6978.558	1.263	200	141044
db	7007.852	0.514	1	141044
health	7011.32	0.606	200	141048
outputs	7007.362	6.378	200	141048
fixedVersion	7007.711	7.152	200	141048
db	7045.405	0.9	1	141048
health	7045.63	1.271	200	141048
outputs	7045.884	8.369	200	141052
fixedVersion	7046.043	7.855	200	141052
db	7079.435	0.457	1	141052
health	7079.602	0.909	200	141052
outputs	7084.471	7.698	200	141052
fixedVersion	7084.675	7.897	200	141052
db	7111.322	0.803	1	141052
health	7111.505	16.541	200	141052
fixedVersion	7127.664	17.638	200	141052
outputs	7127.407	24.059	200	141052
db	7162.444	0.564	1	141052
health	7162.664	0.937	200	141052
fixedVersion	7178.329	6.471	200	141052
outputs	7182.669	10.131	200	141052
db	7193.286	0.378	1	141052
health	7195.496	0.606	200	141052
db	7224.779	0.73	1	141072
fixedVersion	7216.766	9.978	200	141072
health	7226.869	0.801	200	141072
db	7260.355	0.685	1	141072
health	7260.868	1.075	200	141072
outputs	7224.433	44.914	200	141072
fixedVersion	7260.577	15.855	200	141088
db	7295.843	0.658	1	141088
health	7296.113	1.197	200	141088
outputs	7301.376	7.08	200	141504
fixedVersion	7308.699	5.238	200	141520
db	7328.909	0.493	1	141532
health	7329.101	1.043	200	141532
outputs	7340.377	13.954	200	141532
db	7361.347	0.599	1	141532
health	7361.54	1.06	200	141532
fixedVersion	7345.453	23.298	200	141540
db	7394.381	0.416	1	141540
health	7394.542	0.889	200	141540
outputs	7385.392	12.386	200	141540
fixedVersion	7398.362	5.349	200	141540
db	7427.656	0.595	1	141540
health	7427.871	1.112	200	141540
outputs	7428.408	5.949	200	141540
fixedVersion	7434.499	5.619	200	141548
db	7461.656	0.497	1	141548
health	7461.813	0.786	200	141548
db	7495.873	0.663	1	141548
health	7496.166	0.958	200	141548
db	7528.393	0.534	1	141548
health	7528.61	0.947	200	141548
outputs	7466.419	65.319	200	141548
fixedVersion	7471.759	63.58	200	141548
db	7562.022	0.545	1	141548
health	7562.251	1.016	200	141548
outputs	7562.709	6.692	200	141548
fixedVersion	7566.763	6.549	200	141548
db	7597.803	0.653	1	141548
health	7598.081	1.007	200	141548
fixedVersion	7604.453	11.127	200	141560
db	7631.2	0.617	1	141564
health	7631.473	0.957	200	141564
outputs	7599.334	48.906	200	141564
fixedVersion	7646.224	7.184	200	141568
db	7663.86	0.526	1	141568
health	7664.012	0.687	200	141568
outputs	7681.061	14.238	200	141568
db	7695.548	0.92	1	141568
health	7695.745	1.938	200	141568
fixedVersion	7685.738	27.109	200	141568
db	7729.781	0.594	1	141568
health	7729.977	1.22	200	141568
db	7761.988	0.618	1	141568
health	7762.16	1.193	200	141568
outputs	7729.464	54.691	200	141568
fixedVersion	7744.692	45.836	200	141572
db	7794.387	0.629	1	141572
health	7794.634	1.58	200	141572
db	7827.592	0.507	1	141572
health	7827.777	0.964	200	141572
fixedVersion	7821.559	17.136	200	141572
db	7864.678	0.804	1	141572
health	7864.927	1.152	200	141572
db	7900.559	0.393	1	141572
health	7900.7	0.825	200	141572
outputs	7815.574	89.601	200	141572
fixedVersion	7871.142	48.967	200	141572
db	7932.779	0.637	1	141572
health	7933.014	0.801	200	141572
outputs	7936.609	8.494	200	141572
fixedVersion	7952.578	6.015	200	141572
db	7965.873	0.815	1	141572
health	7966.134	1.1	200	141572
outputs	7977.548	8.754	200	141572
fixedVersion	7990.843	6.071	200	141572
db	7999.542	0.477	1	141572
health	7999.725	0.814	200	141572
outputs	8018.49	6.62	200	141576
db	8031.449	0.531	1	141576
health	8031.635	1.899	200	141576
fixedVersion	8028.398	11.934	200	141576
db	8063.73	0.405	1	141580
health	8064.283	0.716	200	141580
db	8098.582	2.043	1	141580
health	8098.939	3.405	200	141580
outputs	8056.603	50.923	200	141580
fixedVersion	8076.595	35.548	200	141580
health	8138.836	1.338	200	141592
outputs	8139.443	10.591	200	141592
fixedVersion	8143.368	13.137	200	141592
db	8137.747	19.053	1	141592
health	8173.474	4.55	200	141604
db	8192.525	0.475	1	141604
outputs	8182.779	27.982	200	141604
health	8210.914	0.82	200	141604
fixedVersion	8192.1	22.531	200	141604
db	8223.409	0.446	1	141604
health	8244.185	1.941	200	141604
outputs	8243.555	10.743	200	141612
fixedVersion	8244.779	13.154	200	141612
db	8254.503	3.896	1	141612
health	8281.853	13.328	200	141624
db	8297.4	0.402	1	141644
fixedVersion	8295.528	6.826	200	141652
outputs	8295.336	7.417	200	141652
db	8329.167	0.427	1	142164
health	8328.961	0.922	200	142164
outputs	8335.342	4.76	200	142164
fixedVersion	8335.038	5.447	200	142164
db	8363.071	0.558	1	142164
health	8363.276	0.912	200	142164
fixedVersion	8371.889	4.961	200	142164
outputs	8371.565	5.645	200	142164
db	8395.904	0.951	1	142164
health	8396.341	1.441	200	142164
fixedVersion	8409.921	7.049	200	142164
outputs	8410.228	7.199	200	142164
db	8428.395	0.652	1	142164
health	8428.621	1.287	200	142164
fixedVersion	8448.406	5.862	200	142168
outputs	8448.815	5.993	200	142168
db	8462.546	0.489	1	142168
health	8462.735	1.087	200	142168
db	8496.681	0.691	1	142168
health	8496.952	1.035	200	142168
fixedVersion	8487.28	17.734	200	142168
outputs	8487.965	17.528	200	142168
db	8531.306	0.582	1	142168
health	8531.538	1.15	200	142168
fixedVersion	8537.384	6.345	200	142168
outputs	8537.661	12.532	200	142168
db	8564.952	0.507	1	142168
health	8565.103	0.988	200	142168
fixedVersion	8575.482	5.7	200	142168
outputs	8581.317	4.778	200	142168
db	8598.976	1.038	1	142168
health	8599.268	1.595	200	142168
fixedVersion	8612.884	15.982	200	142176
db	8632.391	0.389	1	142176
health	8632.526	0.723	200	142176
outputs	8617.993	28.913	200	142176
db	8664.549	0.615	1	142176
health	8664.762	1.131	200	142176
fixedVersion	8660.462	6.56	200	142176
outputs	8678.593	8.315	200	142184
db	8698.067	0.697	1	142184
health	8698.233	1.091	200	142184
fixedVersion	8698.524	5.339	200	142188
outputs	8719.872	7.489	200	142188
db	8730.543	0.622	1	142188
health	8730.776	1.057	200	142188
fixedVersion	8735.828	12.464	200	142188
db	8763.485	0.562	1	142188
health	8763.666	0.655	200	142188
outputs	8761.565	5.716	200	142192
fixedVersion	8779.791	4.679	200	142192
db	8795.786	0.719	1	142192
health	8795.993	1.405	200	142192
outputs	8797.493	8.217	200	142192
fixedVersion	8815.601	5.125	200	142192
db	8830.212	0.598	1	142192
health	8830.421	0.787	200	142192
outputs	8838.587	8.276	200	142192
fixedVersion	8852.489	5.82	200	142204
db	8862.938	0.787	1	142204
health	8863.125	1.117	200	142204
outputs	8878.865	7.836	200	142204
fixedVersion	8890.498	5.393	200	142204
db	8896.028	0.479	1	142204
health	8896.141	0.864	200	142204
outputs	8918.501	10.803	200	142204
db	8930.523	0.517	1	142204
health	8930.682	2.618	200	142204
fixedVersion	8929.702	8.055	200	142204
db	8965.794	1.181	1	142204
health	8966.477	1.997	200	142208
outputs	8965.356	12.016	200	142208
fixedVersion	8968.645	13.39	200	142208
db	8998.268	0.532	1	142208
health	9002.012	1.017	200	142208
outputs	9010.161	17.949	200	142208
fixedVersion	9013.322	19.107	200	142208
db	9036.783	0.472	1	142208
health	9041.356	1.233	200	142208
outputs	9059.427	20.756	200	142812
db	9068.667	12.109	1	142812
health	9080.416	10.065	200	142824
fixedVersion	9064.558	34.552	200	142824
db	9125.367	0.592	1	142824
outputs	9120.578	6.659	200	142824
health	9133.707	1.268	200	142824
fixedVersion	9133.905	6.623	200	142824
db	9160.541	0.638	1	142824
outputs	9160.797	5.509	200	142824
health	9165.755	2.177	200	142824
fixedVersion	9170.348	7.607	200	142828
db	9193.367	0.53	1	142828
health	9203.69	2.155	200	142828
outputs	9202.381	14.109	200	142828
fixedVersion	9211.487	10.496	200	142828
db	9229.101	0.904	1	142828
health	9239.386	1.087	200	142828
outputs	9252.544	7.102	200	142828
fixedVersion	9252.851	7.371	200	142828
db	9262.638	0.465	1	142828
health	9273.803	0.843	200	142828
db	9295.825	0.525	1	142828
fixedVersion	9295.703	5.259	200	142828
outputs	9295.371	5.949	200	142828
health	9305.89	0.664	200	142828
db	9328.576	0.497	1	142828
health	9337.794	0.667	200	142836
outputs	9333.599	5.218	200	142836
fixedVersion	9333.39	5.789	200	142836
db	9360.391	0.683	1	142836
health	9371.563	1.375	200	142836
outputs	9371.916	5.765	200	142836
fixedVersion	9372.111	6.219	200	142836
db	9397.063	10.44	1	142848
health	9407.021	8.608	200	142848
outputs	9409.748	11.689	200	142848
fixedVersion	9410.024	11.92	200	142848
db	9448.857	0.747	1	142940
health	9449.189	1.062	200	142940
fixedVersion	9453.76	5.063	200	142944
outputs	9453.488	5.684	200	142944
db	9483.773	0.867	1	142944
health	9484.092	1.473	200	142944
fixedVersion	9491.308	6.359	200	142944
outputs	9491.625	6.593	200	142944
db	9517.035	0.575	1	142944
health	9517.269	1.014	200	142944
fixedVersion	9530.062	6.362	200	142944
outputs	9530.406	7.398	200	142944
db	9549.587	0.541	1	142944
health	9549.82	0.965	200	142944
fixedVersion	9568.391	5.842	200	142956
outputs	9568.692	6.248	200	142956
db	9580.587	0.66	1	142956
health	9581.362	1.121	200	142956
fixedVersion	9606.575	5.014	200	142960
outputs	9606.9	5.137	200	142960
db	9612.519	0.437	1	142960
health	9613.358	0.647	200	142960
db	9644.035	0.698	1	142960
health	9644.471	0.743	200	142960
fixedVersion	9643.621	6.366	200	142960
outputs	9643.9	6.699	200	142960
db	9676.815	0.655	1	142960
health	9677.072	0.991	200	142960
fixedVersion	9681.514	7.215	200	142960
outputs	9681.874	9.401	200	142960
db	9709.312	0.502	1	142960
health	9709.481	0.941	200	142960
fixedVersion	9722.58	6.542	200	142960
outputs	9722.86	7.147	200	142960
db	9741.511	0.499	1	142960
health	9741.676	1.056	200	142960
fixedVersion	9761.496	5.81	200	142960
db	9773.397	1.048	1	142960
outputs	9761.875	12.416	200	142960
health	9773.566	1.307	200	142960
fixedVersion	9798.666	5.326	200	142960
db	9804.344	0.379	1	142960
health	9805.66	0.768	200	142960
outputs	9805.434	15.446	200	144028
db	9835.661	0.457	1	144028
health	9836.292	0.717	200	144028
fixedVersion	9835.354	6.439	200	144036
outputs	9852.404	5.715	200	144036
db	9868.461	0.572	1	144036
health	9868.699	1.11	200	144036
fixedVersion	9872.734	6.588	200	144036
outputs	9889.982	9.252	200	144040
db	9901.385	0.495	1	144040
health	9901.585	0.889	200	144040
fixedVersion	9912.179	6.159	200	144044
db	9933.387	0.423	1	144044
health	9933.546	0.778	200	144044
outputs	9931.294	7.813	200	144044
fixedVersion	9949.61	5.961	200	144064
db	9967.292	0.647	1	144072
health	9967.55	1.16	200	144072
outputs	9969.285	6.304	200	144072
fixedVersion	9987.961	7.462	200	144072
db	9999.775	0.58	1	144072
health	9999.966	1.051	200	144072
outputs	10007.312	5.638	200	144072
db	10032.365	0.59	1	144072
health	10032.586	0.964	200	144072
fixedVersion	10028.012	6.095	200	144072
outputs	10045.575	7.587	200	144072
db	10065.544	1.408	1	144072
health	10065.879	1.944	200	144072
fixedVersion	10066.463	7.419	200	144072
outputs	10084.419	10.964	200	144076
db	10099.605	0.688	1	144076
health	10099.818	1.151	200	144076
fixedVersion	10104.388	16.666	200	144076
db	10133.685	0.47	1	144076
outputs	10127.79	5.747	200	144076
health	10133.821	0.747	200	144076
fixedVersion	10152.548	4.822	200	144076
db	10166.361	0.567	1	144076
health	10166.728	0.939	200	144076
outputs	10166.507	5.064	200	144076
fixedVersion	10189.391	5.505	200	144076
db	10198.95	0.374	1	144076
health	10199.095	0.69	200	144076
outputs	10202.543	4.53	200	144088
db	10230.352	0.41	1	144100
health	10230.501	0.591	200	144100
fixedVersion	10226.593	5.882	200	144100
outputs	10239.357	15.133	200	144100
db	10262.37	0.636	1	144100
health	10262.522	1.015	200	144100
fixedVersion	10262.74	10.857	200	144112
db	10295.507	0.605	1	144112
health	10295.742	1.006	200	144112
outputs	10291.636	6.606	200	144112
fixedVersion	10306.52	4.659	200	144112
db	10328.777	0.638	1	144112
health	10328.994	1.014	200	144112
outputs	10329.205	4.999	200	144112
fixedVersion	10342.773	5.216	200	144120
db	10361.418	0.586	1	144120
health	10361.646	0.945	200	144120
outputs	10365.521	4.67	200	144120
fixedVersion	10379.846	6.218	200	144120
db	10393.625	0.778	1	144120
health	10393.934	1.131	200	144120
outputs	10401.399	6.21	200	144120
fixedVersion	10419.504	4.541	200	144120
db	10426.57	0.43	1	144120
health	10426.72	0.747	200	144120
outputs	10439.867	5.558	200	144120
db	10458.874	0.5	1	144120
health	10459.072	0.77	200	144120
fixedVersion	10455.706	5.171	200	144120
outputs	10479.109	6.869	200	144120
db	10491.233	1.057	1	144120
health	10491.574	1.583	200	144120
fixedVersion	10491.919	6.336	200	144120
db	10524.327	0.555	1	144136
health	10524.527	1.067	200	144140
outputs	10520.816	5.436	200	144140
fixedVersion	10529.34	3.862	200	144252
db	10557.359	0.726	1	144284
health	10557.584	1.039	200	144296
outputs	10557.834	14.578	200	144492
fixedVersion	10564.477	10.612	200	144544
db	10589.596	0.614	1	144560
health	10589.858	0.983	200	144560
outputs	10602.788	9.844	200	144792
fixedVersion	10606.799	9.091	200	144836
db	10622.318	0.596	1	144848
health	10622.538	0.968	200	144848
outputs	10644.347	5.325	200	145068
fixedVersion	10647.338	4.989	200	145124
db	10654.633	0.401	1	145140
health	10654.766	0.741	200	145140
outputs	10681.404	5.712	200	145396
db	10687.242	0.374	1	145408
health	10687.355	0.954	200	145428
fixedVersion	10683.335	7.038	200	145440
db	10723.243	0.865	1	145516
health	10723.545	3.165	200	145524
outputs	10722.706	11.187	200	145732
fixedVersion	10723.751	10.817	200	145732
db	10758.886	1.052	1	145740
health	10759.12	1.803	200	145740
fixedVersion	10766.112	7.465	200	145928
outputs	10765.562	28.996	200	146048
db	10793.412	1.392	1	146048
health	10793.744	1.765	200	146048
fixedVersion	10805.373	7.484	200	146160
db	10829.167	0.567	1	146344
health	10829.385	11.575	200	146344
outputs	10828.816	12.612	200	146344
fixedVersion	10845.812	5.871	200	146468
db	10873.451	0.7	1	146496
health	10873.645	1.146	200	146500
outputs	10873.875	6.145	200	146644
fixedVersion	10883.811	8.214	200	146752
health	10914.861	4.421	200	146976
db	10914.691	5.13	1	146976
outputs	10915.224	6.906	200	146976
fixedVersion	10923.245	4.902	200	147160
db	10954.551	0.526	1	147604
health	10954.32	1.293	200	147612
outputs	10954.708	6.054	200	147792
fixedVersion	10959.534	5.006	200	147864
db	10987.53	0.539	1	147880
health	10987.76	0.949	200	147880
outputs	10992.474	5.279	200	148084
fixedVersion	10995.335	5.997	200	148160
db	11019.65	1.907	1	148176
health	11020.647	1.232	200	148176
outputs	11029.519	6.077	200	148384
fixedVersion	11032.312	7.862	200	148456
db	11054.371	0.54	1	148500
health	11054.566	0.814	200	148500
outputs	11068.833	5.948	200	148716
fixedVersion	11071.802	6.275	200	148776
db	11087.411	0.637	1	148788
health	11087.651	1.028	200	148788
outputs	11106.399	6.391	200	149012
fixedVersion	11109.318	6.721	200	149060
db	11119.859	0.512	1	149076
health	11120.059	0.9	200	149076
outputs	11144.402	7.06	200	149332
db	11151.6	0.416	1	149332
health	11151.725	0.677	200	149340
fixedVersion	11147.346	7.05	200	149368
db	11183.651	0.479	1	149452
health	11183.792	1.058	200	149452
outputs	11183.328	5.715	200	149628
fixedVersion	11184.378	7.643	200	149680
db	11217.635	0.497	1	149692
health	11217.852	0.828	200	149696
outputs	11219.283	4.968	200	149888
fixedVersion	11223.369	4.28	200	149972
db	11248.344	0.376	1	149988
health	11248.408	0.821	200	149988
outputs	11256.695	5.288	200	150208
fixedVersion	11258.335	8.247	200	150268
db	11280.818	0.715	1	150280
health	11281.059	1.155	200	150280
outputs	11293.368	21.793	200	150668
fixedVersion	11304.134	11.841	200	150672
db	11315.37	1.743	1	150720
health	11315.496	2.216	200	151088
db	11349.854	0.337	1	151192
health	11349.987	1.047	200	151192
fixedVersion	11349.753	4.862	200	151192
outputs	11349.438	5.579	200	151192
db	11382.365	0.491	1	151192
health	11382.543	0.867	200	151192
outputs	11385.741	5.442	200	151192
fixedVersion	11385.538	6.039	200	151192
db	11415.382	0.661	1	151196
health	11415.579	1.1	200	151196
outputs	11421.346	6.178	200	151208
fixedVersion	11421.583	6.266	200	151208
db	11447.688	0.551	1	151212
health	11447.845	1.156	200	151212
outputs	11459.384	8.916	200	151212
fixedVersion	11459.819	10.794	200	151212
db	11480.137	0.513	1	151212
health	11480.2	1.053	200	151212
outputs	11500.401	5.657	200	151212
fixedVersion	11502.376	6.177	200	151212
db	11512.314	0.372	1	151212
health	11512.449	0.722	200	151212
outputs	11539.627	5.088	200	151212
fixedVersion	11539.994	5.563	200	151212
db	11544.915	0.808	1	151212
health	11545.082	1.152	200	151212
db	11581.57	6.679	1	151212
health	11581.736	7.007	200	151212
outputs	11580.981	10.367	200	151212
fixedVersion	11581.411	10.346	200	151212
db	11621.751	0.452	1	151216
health	11621.932	0.86	200	151216
outputs	11622.329	6.006	200	151220
fixedVersion	11622.474	5.513	200	151220
db	11654.694	0.403	1	151220
health	11654.817	0.899	200	151220
fixedVersion	11659.711	7.042	200	151232
outputs	11659.372	8.665	200	151232
db	11687.797	0.532	1	151232
health	11687.961	1.114	200	151232
outputs	11700.731	14.373	200	151232
db	11720.605	0.528	1	151232
health	11720.765	0.985	200	151232
fixedVersion	11700.388	23.198	200	151232
outputs	11747.905	6.564	200	151232
```

</details>

# W02 直接创作验收

基于 main `048eb3db42361d49363e9e763da001324a59ac9f`。独立 worktree 验收，真实付费模型调用为 **0**。

## 用户路径

已登录用户从工作台点击 **开始创作**，直接编辑空白画布。空白阶段只在当前页面保存临时状态。提交首个文本节点、成功上传图片或创建 Text Workflow 后，草稿自动归属当前账号，默认名称为 **未命名创作**。后续操作自动保存。刷新可恢复上一个已保存草稿，重新登录也能从工作台的 **草稿** 列表继续编辑。

## 可复现证据

| 场景 | 结果 |
| --- | --- |
| 零项目入口 | 使用实际登录表单进入零 Project 账号。开始创作、缩放、切换平移工具、打开文件菜单、打开并关闭上传弹窗后，草稿列表仍为空。已有 Project 的账号同样打开独立空画布。 |
| 首次编辑和重试 | 桌面提交首个文本节点，同时快速添加两个便笺。首次 POST 已提交后断开响应，第一次回读只有一个文本节点。显示未确认状态后使用原命令重试，服务端仍是同一草稿，三项编辑均已落盘。另验证请求到达前断网，原键重试时才新增草稿。 |
| 自动保存与隔离 | API 两个并发同键创建只产生一份草稿。后续同键 PATCH 返回同一 Revision；另一个键用过期 Revision 返回 409。未登录或他人读取、修改请求被拒绝，其他账号和普通项目列表查不到草稿。桌面刷新及退出后重新登录均能打开原草稿。 |
| 首次上传 | 独立 RustFS 验证错误文件不创建草稿，成功上传合成 PNG 创建一份草稿、一个 Canvas 图层和一个已验证 Material，未创建 Asset；同键复验保持原 Material。浏览器取消上传前后无写入。 |
| Text Workflow | Chrome 1440px 在已有草稿中创建、绑定和运行。390px 从零项目空白画布以 Text Workflow 为首次写入，提交期间收起表单，固定 v1 绑定仍保存。两次创建均零模型派发。各自点击预检和 Run 后，用注入替身通过正常 HTTP、Worker、PG 提交正式 Output。390px 刷新后通过历史回读同一文本。 |
| 窄屏 | Chrome 390px 的创作入口、Text 保存、显式运行、正文和历史回读可操作。页面无横向溢出，结果正文位于视口内。 |

## 结果与命令

- W02 专项 **4 通过、0 失败、0 跳过**（含父测试），使用独立 PostgreSQL、RustFS、Chrome 和可计数 Text 替身。
- W01 专项 **5 通过、0 失败、0 跳过**。Canvas、Workflow、身份、权限与幂等定向回归 **63 通过、0 失败、0 跳过**。
- `npm run typecheck`、`npm run lint`、`npm run build` 和 `git diff --check` 通过。
- 机器日志和合成截图位于本机 `/tmp/forge-w02-acceptance/`。包括 `w02-exact.log`、`w01-final.log`、`regression.log`、`desktop-empty.png`、`desktop-autosave.png`、`desktop-text-output.png` 和 `390px-text-output.png`。

先运行 `npm run build`。在清洁环境中准备隔离 PostgreSQL 空数据库（`127.0.0.1`，数据库名为 `forge_w02_fixture_<16 位十六进制>`）、独立 RustFS 桶和 Chrome，再设置 `NODE_ENV=test`、`FORGE_W02_FIXTURE_DATABASE`、`FORGE_W02_BROWSER=true`、`FORGE_W02_EVIDENCE_DIR` 及该 RustFS 的 `FORGE_S3_*` 配置，运行：

```sh
node --experimental-strip-types --test --test-reporter=tap scripts/w02-direct-canvas.test.mjs
```

W01 在另一个隔离数据库运行 `scripts/w01-canvas-text.test.mjs`，设置 `FORGE_W01_BROWSER=true`。定向回归在独立 `DATABASE_URL_TEST` 上使用 `--test-concurrency=1` 串行执行 C01 绑定、C02-02 连线、C02-03 Controller/Server、Canvas Output、Image executor 替身、D2/D3 Text 和 P08.5 C1/C2/C3 身份权限测试。

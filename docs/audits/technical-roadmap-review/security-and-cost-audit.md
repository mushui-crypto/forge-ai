# 安全与成本审查

审查方式：只读检查当前工作区、忽略规则、服务端配置读取、代码中的常见凭据形态、测试 Fixture、历史 Git blobs 及路径/URL 模式。该检查不是专业秘密扫描或供应商账户核验。

## 凭据与环境变量

- 本地存在 `.env`，权限为 `0600`；被 `.gitignore` 忽略，未跟踪、未提交。只检查变量是否为空，未输出值：LLM / Image Key 当前均为空；Base URL 和两个模型 ID 非空。
- `.env.example` 有相同的 LLM / Image 分离变量，两个 Key 为空；可以保留为示例配置。
- Gateway 从 Node `process.env` 读取密钥；当前 AI 请求不要求浏览器传 Key，未发现 `VITE_*KEY/TOKEN/SECRET/PASSWORD` 变量。
- 当前工作树的通用模式扫描只命中 TokenBox 测试中的 `*-secret-fixture` 假值；不是凭据。当前 Git 三个提交的 blob 扫描没有命中私钥、常见 GitHub Token 或非空 TokenBox Key 模式。
- 以上结果不能验证此前被发往错误域名的 Key 是否在供应商后台轮换、撤销或仍可使用。上线前需在 TokenBox 账户确认两把 Key 均已轮换；在此之前按可能暴露处理。不要用旧 Key 做真实生成验证。

## 路径、URL、数据与素材

- 本轮在 `docs/audits/phase-04.5-D1/browser-test-results.md` 与 `phase-04.5-E1/browser-test-results.md` 发现 10 个指向本机的绝对图片链接，已改成同目录相对文件名；证据图片链接保持有效。本目录和这两份文档的复扫均未发现个人绝对路径。
- 其他匹配到的 URL 是 `localhost` / `127.0.0.1` 开发测试地址；未发现私有网段 IP 或 `.internal` / `.local` 服务 URL。TokenBox 服务地址存于被忽略的 `.env`，本报告不回显。
- 未发现 SQLite/DB/WAL 文件。正式运行数据保存在浏览器 IndexedDB；因此数据库不在仓库目录，但真实用户数据可能存在于开发者浏览器 Profile。历史 `docs/audits/**` JSON 与截图属于测试/演示证据，上传前仍需抽样确认不含真实用户数据。
- 本机有 `dist/`、`node_modules/`、`public/assets/`、根目录素材、`portfolio/`、`背景/`、Phase 02 SVG 与截图目录；其中已被忽略规则覆盖。`.impeccable/live/config.json` 是本机 Codex skill 状态文件，本轮已加入忽略规则。`docs/prototypes/` 中若干 SVG、PNG、ZIP 未忽略，提交前需明确素材许可和纳入范围。

## 网关暴露与请求数据

- `server/index.mjs` 默认监听 `127.0.0.1`，本地开发安全边界较窄；设置 `HOST` 可监听其他地址。当前没有用户认证、项目授权、速率限制或日/月额度。
- `/api/ai/usage` 读取最近 100 条进程内项目/任务/用量记录，没有单独认证。若部署到共享/公网环境，需要先补鉴权与租户隔离。
- Chat/Image 请求将 prompt 与项目上下文发给 TokenBox。当前上下文长度有限制，但没有内容脱敏、保留策略或用户数据处理说明。
- API Key 不进入前端是正确边界；同源检查不能替代身份授权和费用限额。

## 成本与重复扣费风险

- 记录 token 数与耗时，但没有价格、费用、货币、预算硬限制；图片用量可能没有 token 统计。无法对 TokenBox 账单做任务级对账。
- Gateway 每进程仅保留最新 100 条成功用量，重启即丢失；失败/取消调用没有完整的持久结算状态。
- 没有请求幂等键、速率限制或调用配额。响应超时/客户端断开后，供应商可能已完成请求；重试会再次产生费用。
- Image API 当前请求单张图片，但不同模型/尺寸可能按请求计价；尚无费用上限或确认弹窗。

## 安全结论

本地 Key 当前为空且没有进入 Git 历史；凭据轮换状态仍未解决。当前可作为本地单用户实验代码，不能把它直接暴露为无认证的共享生产 Gateway。个人绝对路径与未审查的原型素材是上传前需处理的仓库内容。


# FORGE AI Game Skill 离线验证

本目录存放领域来源、候选 Skill、评测夹具和离线运行入口。产品仍通过原有 Game Director 路径工作。 [首轮方案](../docs/architecture/game-skill-training-proposal.md)

| 内容 | 路径 |
| --- | --- |
| 冻结来源与许可 | [来源登记](references/source-register.md) |
| 公开任务、保留题、评审断言及门槛 | [评测说明](evals/README.md) |
| 候选 Skill | [Game Design 0.1.0](skills/game-design/SKILL.md)、[Gameplay Design 0.1.0](skills/gameplay-design/SKILL.md) |
| 本地游戏工程回归 | [Phaser 3.90.0 夹具](fixtures/phaser-3.90.0/README.md) |
| 首轮证据与待验证项 | [离线验证报告](offline-evaluation.md) |

## 复跑

根目录下使用 Node 24 运行校验。`check` 核对评测文件、Skill 内容指纹和标准正文格式。评测说明另列夹具、人工评分及保留题的使用方式。

```sh
node --experimental-strip-types skill-training/run-offline.mjs check
node --test skill-training/evals/verify-anchors.test.mjs
```

对同一份已下载权重记录 SHA-256，在同一台机器、同一模型进程和相同采样配置下运行下面的命令。运行器只访问 `127.0.0.1`，直接连接且不跟随重定向。本地监听必须是实际推理进程，不能是远程服务的转发器。

本轮的本地入口使用 `node-llama-cpp@3.22.3`。它可安装在仓库外的临时目录。`forge_gguf` 指向已下载并核验的 GGUF 文件，具体权重与哈希见评测报告。 [node-llama-cpp 文档](https://node-llama-cpp.withcat.ai/guide/chat-session) · [Qwen 权重](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/blob/main/qwen2.5-1.5b-instruct-q4_k_m.gguf)

```sh
forge_model_runtime=$(mktemp -d)
npm install --prefix "$forge_model_runtime" --no-audit --no-fund node-llama-cpp@3.22.3
node skill-training/local-model-server.mjs \
  "$forge_model_runtime/node_modules/node-llama-cpp/dist/index.js" "$forge_gguf" local-eval 11847
```

在另一终端运行评测。服务须回传相同模型别名。首次运行会创建新文件。中断后用新证据目录重跑。

```sh
forge_skill_evidence=$(mktemp -d)
node --experimental-strip-types skill-training/run-offline.mjs prepare "$forge_skill_evidence"
node --experimental-strip-types skill-training/run-offline.mjs run-a "$forge_skill_evidence" local-eval 11847
node --experimental-strip-types skill-training/run-offline.mjs run-b "$forge_skill_evidence" local-eval 11847
node skill-training/prepare-review.mjs "$forge_skill_evidence"
```

`prepare` 固定测试集摘要、来源摘要、现行 Director 基础指令、输出结构、采样设置及合成项目事实。A 组以当前 Director 指令为基础，B 组只向同一提示追加对应版本的 `SKILL.md` 正文。两组共用现有 Director 的纯函数检查，执行工具、业务数据库、Provider Adapter 和 Game Agent 路由均不参与。工程题在这条文本路径中只收到任务与项目事实，真实运行由 Phaser 夹具单独取证。命令退出 0 表示采样结束，`contractPass` 仍须逐条检查。保留题结果和带分组标签的原始记录留在临时证据目录，评审时仅提供匿名样本。

`prepare-review` 检查每题和轮次的完整性，生成随机打乱的 `review-samples.json` 和单独的 `review-key.json`。评审可看冻结题目、评分量表和匿名样本，分组映射由评测保管人保留。

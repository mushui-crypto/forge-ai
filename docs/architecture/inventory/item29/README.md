# Item29 当前依赖证据与下一步规格

## 提交前核查（当前权威范围）

独立复审97f45bc退回的loader漏扫已修复：直接require的局部别名、named/default/namespace模块导入、require('node:module')、createRequire属性调用及对象解构、返回loader和局部别名链均按checker绑定跟踪。参数/局部同名require与普通对象createRequire不误认；loader/factory/module对象逃逸或动态属性使用产生computed loader-escape/factory-escape，生产范围失败。持久fixture包括复审两条最小复现、解构、未知目标、逃逸、合法shadow/type/资产；这取代下文历史的非named createRequire未覆盖描述。仍不追踪跨模块函数参数、第三方loader封装、eval或任意可变对象数据流，不宣称沙箱或传递边闭合。

仓库代码 `rg -n createRequire --glob '*.{ts,tsx,mjs,cjs,js}'` 无现有调用；生成器新增 named import alias→createRequire返回值→局部alias链的绑定解析与负向fixture。针对性负向覆盖 dynamic literal、new URL、混合import/export、@ alias、require/createRequire alias；未知 computed 在 src/server/src 值范围失败，不声明安全。checker 现在启用 allowJs，确保JS绑定遮蔽真实生效。

执行wrapper搜索发现71个候选文件，完整来源清单见 [execution-wrapper-files.txt](./execution-wrapper-files.txt)，复现 `rg -l 'Runtime.evaluate|\.evaluate\(|\.evaluateHandle\(|addInitScript' scripts --glob '*.{mjs,ts,tsx,cjs,js}'`。其中CDP两个run helper明确把函数转字符串交Runtime.evaluate；h1/i1 scenarios明确在浏览器运行，已采用四个精确文件上下文声明。其余 evaluate 字符串/模板插值及自定义wrapper仍是分析限制，不声称其字符串内部import已穷尽；这些属于测试scripts范围，不豁免生产src/server。HTML/CSS、shell/Python、eval、createRequire namespace/property/destructuring/逃逸与可变alias赋值仍未建完整数据流；生产中新加这些表达式可能绕过当前直接语法门禁，需独立复审与后续加强，不能按全仓闭合验收。

精确剩余例外只是报告范围：scripts/release/ag-rec-lab-profile.cjs:5 的 `/app/node_modules/pg` 为容器路径；server/game-engine-templates/cocos/assets/ForgeRelay.ts:1 的 `cc`、server/game-engine-templates/phaser/src/main.js:1 与 skill-training/fixtures/phaser-3.90.0/seed/src/main.js:1 的 `phaser` 为独立模板包。没有添加全局包豁免，若这些未解析代码出现在受保护生产目录会失败。JSON schema为outside-inventory数据边，54 CSS/SVG为资产边；9 computed逐条来源、表达式、上下文和分类保留在机器快照。

权威复现 `node --test scripts/item29-dependency-snapshot.test.mjs`；`node scripts/item29-dependency-snapshot.mjs /tmp/item29-current.json --check`；再输出另一路径 `cmp`。typecheck/lint/build与diff-check在提交前实际执行，结果向协调者报告；以下首轮与第二阶段数值保留作历史，不把局部门禁等同全仓约束。任务池新增：执行字符串分析/非named createRequire绑定和逃逸检测待后续，owner/兼容策略仍待产品决策。

## 第二阶段本地实现（覆盖下文首轮限制中的已修复项）

已实现混合 import/export 双边、type import-equals、绑定遮蔽 require、import(new URL(..., import.meta.url))、query/fragment 归一化、CSS/SVG 资产分类。浏览器上下文包括 src、evaluate/evaluateHandle/addInitScript 回调，以及经源代码核验的两个 CDP run helper 和两个独立浏览器 scenario 文件；后四者是明确执行上下文声明，并非 import 边 allowlist。其他自定义执行 wrapper 尚不推断。computed 每条保留 expression，分类 historical-fixture/compatibility/optional-package/unknown，不做不可靠常量猜测。

输入改为 tracked + untracked（尊重 Git ignore）的所有代码，避免新增未暂存代码漏检；不包括 node_modules/忽略的生成目录，已有被跟踪模板仍覆盖。当前可审快照 `/tmp/item29-v2.json`，二次生成 `/tmp/item29-v2-repeat.json` 以 cmp 验证确定性。文件增加会改变节点数，不能固定拿首轮667比较完成率。

本地本轮：669节点、4498引用，2773 internal、1269 builtin、388 external、54 asset、9 computed、1 unresolved-local（release容器内 /app/node_modules/pg）、3 unresolved-bare（cc/phaser模板）、1 outside-inventory（JSON schema）；诊断0、runtime SCC0/type SCC2/combined SCC3，跨层157。fixtures通过，门禁通过，cmp一致；lint通过。未运行typecheck/build/数据库/浏览器/Linux验收（未改业务代码）。

执行 `node --test scripts/item29-dependency-snapshot.test.mjs`（隔离临时目录，覆盖 alias、JS→TS 扩展解析、re-export、混合 type/runtime、import-equals、dynamic/new URL、require 遮蔽、SCC、资产、负向越界及合法共享）和 `node scripts/item29-dependency-snapshot.mjs /tmp/item29-v2.json --check`。两者已接现有 CI checks job；越界、生产范围未知代码引用及解析诊断均失败退出。无157边白名单；src→server/pg/指定S3 SDK、server→Local service/database 的值边为零例外规则，type-only 保留报告并允许。共享 helper/graph/contracts 和旧浏览器 Local 内部边正常通过。

门禁局限仍明确：只约束直接语法边，不做依赖包传递分析；普通 import 保守归 runtime；createRequire 别名、require 属性调用、import.meta.glob、eval/字符串脚本与URL变量的数据流仍不覆盖，new URL 仅作为 import 参数解释，不将普通资源 URL 误认代码执行。外部网络 URL 当前为 unresolved-bare，在生产代码范围会失败；scripts 未解析项仅报告。type-only 未解析引用目前只报告。provider adapter 通过禁止整个 server/src 的浏览器值边覆盖，浏览器同名 HTTP transport 保留。runtime SCC0仍仅针对已解析图。

任务池：直接边界与分类 fixture/CI 已本地完成，尚未提交或证明远端 CI；剩余为自定义浏览器执行入口/别名 require 的更严格绑定分析、静态 const 动态求值及代码边 resolver fixture 扩充。全仓架构治理、状态owner与Local迁移没有完成声明。

基于 HEAD `6b067941b6905bc3c9928b74bb8d731b7bb4db8b`；未独立确认远端 main。保留原 package-lock.json 修改；没有提交、业务改动、数据迁移或模型调用。

复现：仓库根运行 `node scripts/item29-dependency-snapshot.mjs /tmp/item29-snapshot.json`。本次完整机器证据在该路径；再次输出到另一文件并 `cmp` 完全一致，`node --check scripts/item29-dependency-snapshot.mjs` 通过。生成器自身是未跟踪文件，当前 git-tracked 输入故意不包含它；提交后节点数会改变。

实际覆盖全部 Git 跟踪 JS/TS（含 src、server、scripts、模板、skill-training fixture、根配置），667 节点、4486 引用记录：2758 internal、387 external、1260 builtin、68 unresolved-local、3 unresolved-bare、9 computed、1 outside-inventory，解析诊断 0。边保留源路径、行、声明类别、type/runtime、目标及解析状态。数量是引用记录而非去重文件对。157 条 server→src 跨层引用；src→server 静态解析边 0；src 对 pg/@aws-sdk 的直接字面量引用 0。server 对 src/services 与 src/infrastructure/database 的 runtime 直接边 0。

runtime SCC 0；type SCC 2（workflow-runtime 四文件簇、postgres/domain-repositories）；合并 SCC 3，另外包含 Local material/repository 四文件簇。完整成员见 JSON。此结论仅针对已解析语法边，不能证明运行时无环。

16 个 server→src 值目标集中于 repository 的 shared/graph/binding/registry/canvas 等、agent artifact/proposal/review/actions/direct-asset、production/domain、game catalog 和两个 shared helper。候选 owner：repository 纯图与合同由 Workflow/Canvas owner，agent 合同由 Agent owner，export builder 由 Asset/Export owner，catalog 由 Game Engine owner。目录位于 infrastructure 不证明它执行 Local I/O；必须按文件审查副作用后再定例外。已记录兼容方向是共享 export/input helper（inventory 06/07）与旧 Local 保留；没有在本批批准任何新的宽目录例外。

历史差异：ee92ef4 底图并非当前快照，旧 server→services/export 已消失、现为 src/shared/export-file-builder；旧无循环判断现在有语法图证据，但严格限于解析子图。历史双 Provider 是 browser transport/server adapter 的有意边界，不能按名称合并。Local/Server、Execution/Output、usage/review 等平行实现需要语义审计，import 图无法证明 owner 唯一。

## 分析限制（必须随报告保留）

- 使用现有 TS 5.7.3 与根 bundler tsconfig、alias @/*；不是 Node/Vite 的完整执行解析器。外部依赖解析路径受本机安装影响，未比较 lockfile。
- type 为显式 type-only；未使用 checker 推断普通 import 被 TS 擦除，故 runtime 是保守语法候选。混合 import 同时记录 type 边，混合 export 尚未单独记录其 type 子集；import-equals 的 type-only 标记尚未细分。
- 68 本地未解析包含浏览器 evaluate 回调中的 /src 与 /scripts URL，不能强行当宿主绝对路径；需下一批增加执行上下文分类。9 computed 涉及 frozen/history fixture、兼容路径和 local-model-server，全部显式保留，未猜目标。3 bare 是模板/fixture 的 cc/phaser。JSON schema 1 条列 outside-inventory，不当丢失。
- require 是语法候选，未做 lexical binding/createRequire 别名追踪；未覆盖 import.meta.glob、new URL、eval/字符串源码、子进程、HTML/CSS、Python/shell、第三方依赖传递边。未跟踪/忽略的生成输出与 node_modules 不进节点；仓库跟踪模板没有排除。当前不具备可阻断全仓的健全性。
- 未跑 typecheck/lint/build/数据库/Linux/浏览器；本批是证据生成器与规格，无产品改动。

## 最小可执行门禁实施规格（待下一批）

先修正生成器上述语义并加独立临时目录 fixture；不得把当前 JSON 整体转成 allowlist。第一条门禁限 src 的直接 import/export/dynamic/require→server/src、pg、@aws-sdk/client-s3、@aws-sdk/s3-request-presigner，以及 server/src→src/services、src/infrastructure/database 的值边；当前这些直接边为零，可零例外实施。server provider adapter 的确切目录/文件由当前服务端 owner 清单确认后纳入，不能靠名字含 provider 猜测；src/ai/tokenbox-adapter 是合法 HTTP transport。

负向 fixture 必须覆盖相对路径、@ alias、re-export、侧效应 import、动态字面量、计算/未知模块失败、require 与遮蔽、query/file URL 绕过；正向覆盖显式 type-only（报告但首条值门禁允许）、混合导入、shared 两 helper、browser transport、node builtin。门禁生产范围严格 src/server/src；scripts 的浏览器 URL 与历史动态 fixture 继续报告而不误杀，不能作为产品例外。CI 在现有 lint/test job 中运行独立 generator fixture 与 boundary test，无数据库依赖；报告命令继续覆盖全仓。禁止新增运行时 SCC 作为第二条候选，须先补齐 unresolved 分类并验证 type 擦除与动态上下文。不要声称局部 import-boundary 已完成此门禁。

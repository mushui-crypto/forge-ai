# Item30：测试责任与 PG 前置条件

基线 main `76fc7b3`（GitHub API 验证）；这是有界静态审计和局部实现，不是全仓测试已通过证明。

|入口|真实选择|环境与退出责任|
|---|---|---|
|npm test|package.json 的 scripts/*.test.mjs|混合纯合同、PG、媒体与浏览器；exit 0 可包含 skip|
|test:postgres|package.json 中22个显式文件|PG；storage需要RustFS；部分文件缺DB skip；provider使用注入fetch而非真实收费模型|
|phase09 三入口|scripts/lib/phase09-regression.mjs 的 phase09Steps|两轮，npm test与postgres/C01/G01/C02/R1重叠；R2/3/4不在glob；保留历史验收顺序|
|browser aliases|package.json 的 test:browser:*|Chrome/CDP/端口，以及各自DB、RustFS、dist；不能仅因文件存在算执行|
|test:pr03:derivatives|pr03-material-derivatives.integration.mjs|不在默认glob，但CI明确调用；PG/RustFS|
|test:pp-v11:linux|pp-v11-linux-acceptance.sh 的四个 suite|Docker Linux、私有cgroup v2/特权、PG/RustFS；REQUIRE_MEDIA=true，pipefail传播失败；CI未调用完整入口|
|CI|.github/workflows/ci.yml 的逐步显式命令|不调用完整npm test/phase09/Linux；asset queue只选metered conflicts子集；workflow文本不能证明某次Actions执行或branch protection|

基线149个顶层 *.test.mjs中39个路径被CI文本引用，110是显式引用差集，不是绝对不可达或失败数。新增测试后此计数失效；应重新枚举并检查间接导入、test-name-pattern与内部条件，不把快照维护成第二权威manifest。identity/membership/authorization/persistence、provider、Output Phase B等是CI直接选择的缺口候选；是否新增遗漏需逐文件git历史确认。

风险排序：phase09 exit0+skip及resume复用（本批只收口PG连接）；显式CI与glob漂移；历史两轮中重复完整子集；fixture browser条件执行；Linux专属验收未接常规CI。完整列表及命令的审计草稿在本机 /tmp/item30-test-matrix.md，不作为仓库运行配置。

## 本批行为与配置来源

每次入口含resume在任何checkpoint读取/复用之前执行PG探针。显式 DATABASE_URL_TEST 优先，显式空白直接 PG_ENV_MISSING；未定义时只从仓库根 .env.postgres 解析同名字段。此来源来自既有p085-b/p085-e等测试合同，不读取通用.env，不把其他文件字段装入process.env。解析文件内容不等于不接触其字节；保证是仅选择同名配置且不加载或输出其他字段。

成功探针地址原样传给每个子步骤 DATABASE_URL_TEST，防止连接与测试使用不同配置。失败仅输出 PG_ENV_MISSING 或 PG_UNREACHABLE，CLI exit 1，不输出URL或原异常；connect/query finally执行end。SELECT 1仅证明连接/只读查询，不证明建库权限、RustFS/Chrome、专用fixture、媒体cgroup或业务suite无skip。checkpoint原源码hash与成功复用保留，不提供环境指纹一致性保证。

注入单元覆盖显式优先、缺失/空白、只选择DB字段、connect/query/end失败脱敏与关闭。临时CLI fixture覆盖三阶段已完成与旧指纹checkpoint均不能绕过PG检查，新增合成.env.postgres验证probe与全部下游调用相同地址、额外秘密字段不加载且日志/报告无地址。每个fixture使用独立mkdtemp/cwd/子进程env，未修改宿主process.env，不读取真实env文件。真实集成独立临时PG，成功与不可达无skip；CI绑定已有PG service，不运行昂贵全量。

## 验证边界

首次组合因新增旧checkpoint fixture缺logDirectory触发清理失败，原11项runner通过但组合不是绿色；保留 /tmp/item30-first-combined-failure.log。修正fixture保留完整旧报告后，完整受影响组合的最终结果另记于ADR与PR，日志 /tmp/item30-final-combined.log；禁止用定向重跑掩盖首次失败。

未改变产品行为、测试断言、既有timeout、phase09顺序或两轮；未安装依赖、未修改原lockfile。未运行真实provider或完整phase09/Linux验收。远程最终head CI与独立复审属于交付后续证据，未观测前保持待验状态。

最终完整组合重跑：node --test scripts/phase09-regression.test.mjs scripts/phase09-preflight.test.mjs scripts/phase09-preflight.integration.mjs scripts/check-script-syntax.test.mjs scripts/d1-cleanup-exit.test.mjs；使用独立临时PG容器并于finally移除，结果见 /tmp/item30-final-combined.log。原始组合失败日志保留 /tmp/item30-first-combined-failure.log；新增配置来源与全部子进程地址一致性测试不读取真实env，所有文件并发执行下通过。
最终汇总：31 tests，31 pass，0 fail，0 cancelled，0 skipped。

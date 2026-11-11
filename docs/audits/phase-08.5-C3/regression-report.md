# Regression Report

变更仅增加服务端 authorization helper、security audit module、迁移 007、C3 测试和 package scripts；没有改 Local Service Graph、IndexedDB、Mock Runtime、UI、C1/C2 Membership 行为或 001–006。

验证结果：`npm test` 188/188；`npm run typecheck` 通过；`npm run lint` 通过；`npm run build` 通过；`npm run test:postgres` 6/6 通过；`npm run test:browser:p085-c2` 通过（仅 C2 Session/Membership UI）。C3 专属 Chrome 业务授权测试因 Server API 不存在而未执行，因此不宣称 Local Mode 所有 browser flows 或 C3 API 授权已通过。`git diff --check` 通过。

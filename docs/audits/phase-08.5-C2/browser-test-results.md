# 浏览器测试结果

## Chrome C2 浏览器集成

命令：`npm run test:browser:p085-c2`。使用独立临时 Chrome Profile、Vite 前端和 C1 API，连接 `DATABASE_URL_TEST` 隔离 PostgreSQL。

- 注册后浏览器 Session Cookie 持续有效。
- 通过浏览器同源 API 新建 Server Project 后，刷新页面仍显示项目与 Owner Membership。
- 创建邀请后刷新页面显示 pending 邀请。
- 结果：通过（Chrome headless，2026-11-10）。随机测试账号写入隔离测试库。
- 最终命令运行成功：`npm run test:browser:p085-c2`。脚本在 Chrome 页面内完成注册、创建项目、发邀请，再刷新页面核对 Session、Owner 行和 pending 邀请状态。

## 手动视觉检查

通过本地预览打开 `/#members`，检查登录/注册表单、深色 Industrial Creative 配色、导航激活、层级、窄屏响应式规则及键盘焦点样式。初始未登录状态显示清晰的 Sign in / Create account 表单。视觉检查未提交任何数据库写操作。

## 未覆盖

Chrome 脚本没有自动操作表单键盘提交、窄屏真实设备尺寸、确认对话框、Owner 转让确认、剪贴板或第二账号接受邀请。对应服务端正反向状态由 PG/API 集成测试覆盖；UI 浏览器完整跨账号验收仍待后续补齐。

# Forge Relay

在 Cocos Creator 3.8 中导入解压目录，双击 `assets/Main.scene`，选择浏览器预览。用方向键、WASD 或点击场地移动，收集 3 个橙色部件后进入出口。按 R 或点击 RESET 重玩。

选中场景中的 Canvas，在 Inspector 里编辑 ForgeRelay 组件的移动速度、出生点、出口和部件位置。场地范围为 X −180 至 180、Y −229 至 209。玩法和绘制逻辑位于 `assets/ForgeRelay.ts`。

通过构建面板选择 Web Mobile 可生成浏览器试玩包。选择微信小游戏时，填写小游戏 AppID，选择竖屏和 `Main` 为启动场景。构建后将输出目录导入微信开发者工具进行预览。

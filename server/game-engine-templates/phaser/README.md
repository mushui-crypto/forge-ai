# 零件回收站

Phaser 单机 2D 示例。用方向键、WASD 或屏幕按钮驾驶小车，收集全部零件，然后进入右侧出口。

```sh
npm ci
npm run dev
npm run build
npm run preview
```

`dev` 启动开发预览。`build` 将静态版本写入 `dist/`。可将该目录部署到任意静态站点路径，或通过 `preview` 在本机查看构建结果。

游戏逻辑和关卡坐标位于 `src/main.js`。页面结构位于 `index.html`，界面样式位于 `src/style.css`。

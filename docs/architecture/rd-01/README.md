# R&D-01 / POC-01A

## 仓库基线与选型

基于 `3609319` 建立独立分支。启动前在本地仓库未找到 R&D-01 实现目录或专属文档目录，因此在架构文档下建立本目录。原工作树中的《游戏开发场景能力映射》将 R&D-01 记为预研，该文档来自原工作树的本地资料，本分支基线未跟踪。仓库正式依赖没有 PixiJS、Spine 或 DragonBones。Phaser 作为独立游戏模板存在，适合输入、碰撞与场景玩法。现有 iframe 预览用于原型，Asset/Material/Export 可为未来版本化部件提供存储基础，当前没有锚点和装配合同。

本轮选用 PixiJS 8.23.0 的 Sprite、Container、Graphics 和 ticker，验证刚性拆件、替换和调试。[PixiJS Container 文档](https://pixijs.com/8.x/guides/components/scene-objects/container)说明了变换与子项排序。关节采用独立纯数据求姿，渲染容器只负责统一缩放和绘制顺序。POC 自带 npm 锁文件、Vite 入口及专属浏览器存储键。运行边界是独立静态站点，与 Canvas、Workflow、Asset、Game Agent 无运行时依赖。

## 启动与操作

在仓库根目录运行：

```sh
cd poc/rd-01-poc-01a
npm ci
npm run dev
```

打开 http://127.0.0.1:4178/ 。选择 Idle 或 Walk，然后分别更换服装和武器。可暂停观察，启用关节与部件边界，展开 JSON 查看装配实例和槽位绑定。默认尊重系统减少动态效果设置。刷新保留服装和武器，播放状态回到默认值。异常存储数据回退默认并显示错误。

## 结构与素材

- 单一朝右侧视。横版移动方向、前后肢遮挡与握点关系可直接检查。名义中立姿高度 240 px，头部可见范围约 80 px，躯干与下肢约 160 px。比例按身体轮廓计，武器不计入。
- 坐标原点位于颈部，X 向右、Y 向下，单位为逻辑像素。关节记录为 `[parent, x, y]`，相对父关节。部件锚点以原图左上角为原点，单位为像素。渲染将该像素点对准绑定关节。
- [rig.js](../../../poc/rd-01-poc-01a/src/rig.js) 定义版本化模板、11 个关节、12 个固定层序槽、Idle/Walk 动作和默认装配。默认配置由 `schemaVersion/templateId/outfit/weapon` 构成，固定身体部件由模板解析。当前换装与武器切换保留播放时间和关节结构。动作只写关节旋转及根位移。Idle 1.8 秒，Walk 0.9 秒。
- [parts.js](../../../poc/rd-01-poc-01a/src/parts.js) 包含从零手写的 11 个透明 SVG 部件，使用路径与矩形创建。头、身、上臂、前臂、大腿、小腿靴、手，加两件服装和两件武器。远近肢复用基础图形。服装两款均为 56×72、锚点 (28,2)。武器两款均为 96×24、锚点 (16,12)。其他尺寸和锚点以该文件为准。
- 固定绘制顺序见 `slots`。远肢在躯干后，服装盖在躯干上，近臂和前臂位于服装前，手覆盖武器握柄。关节与边界调试层位于所有部件上方。

## 验收

`npm test` 通过 3 项。覆盖四种部件组合、层序与锚点匹配、错误版本和越槽拒绝，以及两个动作各 121 个采样帧的骨长和循环连续性。`npm run build` 通过。本 POC 使用 JavaScript，未配置独立类型检查或 Lint，未运行正式业务回归。

构建后在另一个终端运行 `npm exec -- vite preview --host 127.0.0.1 --port 4178 --strictPort`，再运行 `node browser.mjs`。浏览器脚本使用 Node 22+ 与 Chrome，可通过 `CHROME_BIN` 指定路径。覆盖 Idle、键盘切换 Walk、换装换武、两种调试叠层、暂停、刷新、390 px 宽度和损坏配置回退。对比 Chrome 截取的预览区域像素，确认 Idle 与换装后的 Walk 持续变化，暂停后画面保持一致。

人工目检 Chrome 实际截图，默认与换装画面均显示完整角色，调试图中握点落在近手，静态层序可读，390 px 下控件纵向排列。截图属于采样证据，未人工逐帧验收。局限包括无足底约束引起的滑步和离地、远臂部分被躯干遮挡、单片硬关节的折角，以及武器与身体在极端动作下尚无碰撞检查。尺寸验证仅覆盖符合相同模板包络的替换件。未验证其他浏览器和设备。

[Idle](../../../poc/rd-01-poc-01a/evidence/01-idle.png) · [Walk 与调试层](../../../poc/rd-01-poc-01a/evidence/02-walk-debug.png) · [390 px 窄屏](../../../poc/rd-01-poc-01a/evidence/03-mobile.png)

## POC-01B 接入建议

将单件服装或武器生成结果先作为候选。供应商与转码放在装配器外。候选生产接口可返回 PNG 字节及以下清单，校验通过且人工核准后由纹理适配器读取固定素材版本：

```ts
type PartCandidate = {
  schemaVersion: 1
  templateId: 'soulpact-side-v1'
  partId: string
  slotId: 'outfit' | 'weapon'
  facing: 'right'
  mime: 'image/png'
  size: [number, number]
  anchor: [number, number]
  layer: number
  occlusion: 'over-torso-under-near-arm' | 'under-gripping-hand'
  sha256: string
}
```

1. 生成时提供朝右参考、透明边缘和部件轮廓约束。入库前解码、去背景并规范化为 RGBA。按目标槽位尺寸从源图裁切、缩放、平移，将人工确认的接缝或握点映射到标准锚点。保留原图与转换记录。
2. 自动检查 PNG 签名及解码、像素尺寸、透明像素和非空主体、包络边界、摘要、模板版本、槽位、锚点坐标和模板层序。返回可定位的错误，例如 `DIMENSION_MISMATCH`、`ANCHOR_MISMATCH`。失败时保留当前已装配纹理和候选记录。
3. 由人工确认实际朝向、接缝位置、握柄语义、轮廓一致性及动态遮挡。通过 Idle/Walk 按相同采样点对照旧部件，更换纹理时保留关节、层序与动作计时。需要改变刚性拓扑或尺寸包络的部件另行审批模板版本。
4. 阶段入口具备装配验证基础。待确认后可先验证一个真实服装或武器候选，记录原始通过率和人工调整，决定是否扩大样本。该接入在本阶段仅定义契约。

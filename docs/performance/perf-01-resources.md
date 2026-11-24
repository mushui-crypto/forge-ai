# PERF-01E 资源读取核查

本轮沿用已有图片派生、签名和资源读取逻辑。构建拆分只改变相关组件加载时机。

| 界面 | 当前资源读取 |
| --- | --- |
| Game Agent 最近资产、全局资产库 | `CreationHome.tsx` 的 `AssetCover` 在卡片接近视口时获取 `thumbnail`，图片延迟下载和异步解码。最近资产使用单独的列表接口，全局资产库按游标读取，每页 50 条。 |
| 项目资产、项目素材和选择器 | 项目资产与素材的列表各按游标读取，每页 50 条。素材网格使用 `MaterialThumbnail` 的 `thumbnail`。选中项目资产时再读取版本和关联素材。 |
| 素材快速预览和关联文件预览 | 用户打开预览后调用 `getMaterialResource(…, 'preview')`。派生图不可用时保持现有 Original 回退。 |
| Canvas 资源选择器 | `useCanvasResources` 按项目、数据版本和搜索词缓存已读取的页面，缓存 20 秒，保留游标分页。引用素材时沿用当前固定的 AssetVersion。 |
| Canvas 已放置图片和生成候选 | `canvasResourcePreview` 和现有 `getMaterialPreview` 兼容接口遵循 Canvas 的 Original 规则。 |
| 短期签名 URL | `material-preview.ts` 按用户会话、项目、素材、变体和派生版本缓存及合并在途请求。会话变化时清理缓存，临近到期时刷新。 |

首页最近资产读取在基线和首次对照中均出现两次请求；会话初始化后更新 `authEpoch` 会取消或重启第一次读取。这条路径属于列表请求，和签名 URL 缓存分开。建议后续先用含实际图片的 fixture 测量，再决定是否调整会话初始化时序。

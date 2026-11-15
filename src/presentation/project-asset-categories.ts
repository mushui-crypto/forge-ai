export const projectAssetCategories = [
  ['all', '全部'],
  ['screens', '界面与 HUD'],
  ['components', 'UI 组件'],
  ['icons', '图标'],
  ['graphics', '图像与插画'],
  ['text', '字体与文案'],
  ['motion', '动效与视频'],
  ['audio', '音频'],
  ['other', '其他'],
] as const

export type ProjectAssetCategory = (typeof projectAssetCategories)[number][0]

export const assetCategoryOptions = projectAssetCategories.flatMap(([value,label])=>
  value==='all'?[]:[{value,label}],
)

type AssetMetadata = { name: string; tags?: string[]; type?: string; mediaType?: string }

export function classifyProjectAsset({name, tags, type = '', mediaType = ''}: AssetMetadata): Exclude<ProjectAssetCategory, 'all'> {
  const explicit=assetCategoryOptions.find(({value})=>tags?.includes(`category:${value}`))
  if(explicit)return explicit.value
  const label = [name, ...(tags ?? []), type].join(' ').toLowerCase().replaceAll('_', ' ')
  if (/^audio\//.test(mediaType) || /\.(mp3|wav|ogg)$/i.test(name) || /音效|音频|配乐|\b(audio|sfx|music)\b/.test(label)) return 'audio'
  if (/^video\//.test(mediaType) || /\.(mp4|mov|gif|lottie)$/i.test(name) || /动效|动画|特效|视频|\b(animation|motion|video|vfx|lottie)\b/.test(label)) return 'motion'
  if (/^(font\/|text\/plain$)/.test(mediaType) || /\.(txt|ttf|otf|woff2?)$/i.test(name) || /字体|文案|本地化|\b(font|typography|text|localization)\b/.test(label)) return 'text'
  if (/图标|徽章|\b(icons?|badges?|glyphs?)\b/.test(label)) return 'icons'
  if (/组件|按钮|进度条|滑块|控件|\b(components?|widgets?|buttons?|sliders?|progress bar)\b/.test(label)) return 'components'
  if (/界面|主菜单|暂停菜单|背包页|\b(hud|screens?|menus?|layout)\b/.test(label) || /\.(uxml|uss|tscn)$/i.test(name)) return 'screens'
  if (/^image\//.test(mediaType) || /\.(png|jpe?g|webp|svg|psd)$/i.test(name) || /插画|背景|贴图|\b(image|sprite|illustration|texture|background)\b/.test(label)) return 'graphics'
  return 'other'
}

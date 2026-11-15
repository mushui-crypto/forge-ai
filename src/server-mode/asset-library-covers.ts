import { classifyProjectAsset, type ProjectAssetCategory } from '@/presentation/project-asset-categories'

const covers: Record<Exclude<ProjectAssetCategory, 'all'>, string> = {
  screens: 'concept/pack.png',
  components: 'concept/mech-material.png',
  icons: 'concept/bronze.png',
  graphics: 'phase-04/environment-concept.png',
  text: 'demo/old-city-story.webp',
  motion: 'phase-04/sprite-sheet.png',
  audio: 'concept/tower.png',
  other: 'demo/first-project.webp',
}

export function defaultAssetCover(asset: Parameters<typeof classifyProjectAsset>[0]) {
  const category = classifyProjectAsset(asset)
  if (category !== 'other') return `/assets/${covers[category]}`

  const type = asset.type?.toLowerCase() ?? ''
  if (/character|角色/.test(type)) return '/assets/phase-04/character-concept.png'
  if (/environment|scene|场景/.test(type)) return '/assets/phase-04/environment-concept.png'
  if (/prop|item|道具/.test(type)) return '/assets/phase-04/game-prop.png'
  if (/model|3d|模型/.test(type)) return '/assets/phase-04/image-to-3d.png'
  return `/assets/${covers.other}`
}

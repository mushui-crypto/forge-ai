export const workflowImageSizes = ['1024x1024', '2048x2048', '4096x4096'] as const
export const workflowImageQualityOptions = workflowImageSizes.map((value, index) => ({
  value, label: ['1K', '2K', '4K'][index]!,
}))
export const workflowImageRatios = ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9']
export const workflowImageRatioOptions = [
  ...workflowImageRatios.map(value => ({ value, label: value })),
  { value: 'custom', label: '自定义' },
]

export type WorkflowImageSize = typeof workflowImageSizes[number]

export function isWorkflowImageSize(value: unknown): value is WorkflowImageSize {
  return workflowImageSizes.some(size => size === value)
}

const DEFAULT_IMAGE_SIZE_SELECTION_MODELS = ['gpt-image-2.6'] as const

export function supportsImageSizeSelection(model: unknown, extraModels?: readonly string[]): boolean {
  if (typeof model !== 'string' || !model) return false
  return (DEFAULT_IMAGE_SIZE_SELECTION_MODELS as readonly string[]).includes(model) || Boolean(extraModels?.includes(model))
}

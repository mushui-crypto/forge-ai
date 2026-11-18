export const workflowImageSizes = ['1024x1024', '2048x2048', '4096x4096'] as const
export type WorkflowImageSize = typeof workflowImageSizes[number]

export function isWorkflowImageSize(value: unknown): value is WorkflowImageSize {
  return workflowImageSizes.some(size => size === value)
}

export function supportsImageSizeSelection(model: unknown): boolean {
  return model === 'gpt-image-2.6'
}

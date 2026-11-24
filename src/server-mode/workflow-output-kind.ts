export type WorkflowOutputKind = 'Image' | 'Video' | 'Text' | 'Audio' | 'File' | 'JSON' | 'Boolean' | 'Asset' | 'Any'

const outputKinds: Readonly<Record<string, WorkflowOutputKind>> = {
  'material.image@1': 'Image',
  'material.video@1': 'Video',
  'text@1': 'Text',
  'material.audio@1': 'Audio',
  'material.file@1': 'File',
  'material.model3d@1': 'File',
  'json@1': 'JSON',
  'boolean@1': 'Boolean',
  'asset-version@1': 'Asset',
  'any@1': 'Any',
}

export function workflowOutputKind(type?: string): WorkflowOutputKind | undefined {
  return type && Object.hasOwn(outputKinds, type) ? outputKinds[type] : undefined
}

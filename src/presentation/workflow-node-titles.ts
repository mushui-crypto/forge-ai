type WorkflowNodeRole = 'input' | 'output'

const roleTitles = { input: 'Input', output: 'Output' }
const defaultNames: Record<WorkflowNodeRole, ReadonlySet<string>> = {
  input: new Set(['Input', 'Text Input', 'Image Input', '文本输入', '图片输入', 'asset.text@1', 'asset.image@1']),
  output: new Set(['Output', 'Canvas Output', 'Text Output', 'Image Output', '画布输出', '文本输出', '图片输出', '生成文本', '生成图片']),
}

export function workflowNodeTitle(role: WorkflowNodeRole, ...names: (string | undefined)[]) {
  // Older layers stored the initial media type as their default name.
  return names.map(name => name?.trim()).find(name => name && !defaultNames[role].has(name)) ?? roleTitles[role]
}

export function workflowNodeRole(node: {type: string; registryVersion?: string; inputs?: readonly unknown[]}): WorkflowNodeRole | undefined {
  if ((node.type === 'asset.text@1' || node.type === 'asset.image@1') && !node.inputs?.length) return 'input'
  if (node.type === 'output.canvas@1' || node.registryVersion?.endsWith('-canvas-output-v1')) return 'output'
}

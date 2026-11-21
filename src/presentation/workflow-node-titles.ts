type WorkflowNodeRole = 'input' | 'output'

type WorkflowNodeLike = { type: string; inputs?: readonly unknown[]; name?: string; registryVersion?: string }

const roleTitles = { input: 'Input', output: 'Output' } as const
const defaultNames: Record<WorkflowNodeRole, ReadonlySet<string>> = {
  input: new Set(['Input', 'Text Input', 'Image Input', '文本输入', '图片输入', 'asset.text@1', 'asset.image@1']),
  output: new Set(['Output', 'Canvas Output', 'Text Output', 'Image Output', '画布输出', '文本输出', '图片输出', '生成文本', '生成图片', '生成节点']),
}

export function workflowNodeTitle(role: WorkflowNodeRole, ...names: (string | undefined)[]) {
  // Older layers stored the initial media type as their default name.
  return names.map(name => name?.trim()).find(name => name && !defaultNames[role].has(name)) ?? roleTitles[role]
}

export function workflowNodeRole(node: WorkflowNodeLike): WorkflowNodeRole | undefined {
  if ((node.type === 'asset.text@1' || node.type === 'asset.image@1') && !node.inputs?.length) return 'input'
  if (['output.canvas@1', 'ai.text.generate@1', 'ai.image.generate@1', 'ai.image.describe@1'].includes(node.type) ||
    node.registryVersion?.endsWith('-canvas-output-v1')) return 'output'
}

export function numberedWorkflowNodeName(role: WorkflowNodeRole, index: number) {
  return `${roleTitles[role]} ${String(Math.max(1, index)).padStart(2, '0')}`
}

/** Return the first readable role name that is not already used in a definition. */
export function nextWorkflowNodeName(nodes: readonly WorkflowNodeLike[], role: WorkflowNodeRole) {
  const used = new Set(nodes.map(node => node.name?.trim()).filter(Boolean))
  const roleCount = nodes.filter(node => workflowNodeRole(node) === role).length
  // Keep the first name compatible with existing canvases; subsequent nodes are numbered.
  if (roleCount === 0 && !used.has(roleTitles[role])) return roleTitles[role]
  for (let index = Math.max(2, roleCount + 1); index < 10_000; index += 1) {
    const candidate = numberedWorkflowNodeName(role, index)
    if (!used.has(candidate)) return candidate
  }
  return numberedWorkflowNodeName(role, Math.max(2, roleCount + 1))
}

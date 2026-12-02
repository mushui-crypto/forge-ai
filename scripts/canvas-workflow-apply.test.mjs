import test from 'node:test'
import assert from 'node:assert/strict'
import {
  analyzeWorkflowForObject,
  applyCanvasInputToWorkflowNodes,
  buildCanvasInputReferences,
  composeAnchoredPrompt,
  composeVisualAnchorInstruction,
  resolveCanvasObjectImageAsset,
} from '../src/components/canvas/canvas-workflow-apply.ts'

const baseTextObject = {
  id: 'obj-text-1',
  name: '角色描述',
  x: 100,
  y: 100,
  width: 240,
  height: 120,
  rotation: 0,
  zIndex: 1,
  locked: false,
  hidden: false,
  domainKind: 'text',
  textMode: 'canvas',
  text: '银发精灵弓箭手，身穿翠绿轻甲',
  references: [],
}

const baseImageObject = {
  id: 'obj-img-1',
  name: '角色参考图',
  x: 100,
  y: 260,
  width: 240,
  height: 240,
  rotation: 0,
  zIndex: 2,
  locked: false,
  hidden: false,
  domainKind: 'image',
  material: { id: 'mat-1', mediaType: 'image/png' },
  references: [{ assetId: 'asset-1', versionId: 'ver-1' }],
}

const assetBackedWorkflow = {
  id: 'wf-asset',
  projectId: 'proj-1',
  name: '角色立绘',
  revision: 1,
  schemaVersion: 2,
  createdAt: '2026-12-02T00:00:00.000Z',
  nodes: [
    {
      id: 'in-text',
      name: '提示词输入',
      type: 'asset.text@1',
      nodeSchemaVersion: 1,
      registryVersion: 'forge-workflow-asset-v1',
      inputs: [],
      outputs: [{ id: 'text', name: '文本', dataType: 'text@1' }],
      parameters: { text: '' },
    },
    {
      id: 'in-image',
      name: '参考图输入',
      type: 'asset.image@1',
      nodeSchemaVersion: 1,
      registryVersion: 'forge-workflow-asset-v1',
      inputs: [],
      outputs: [{ id: 'image', name: '图片', dataType: 'material.image@1' }],
      parameters: { assetId: '', versionId: '' },
    },
    {
      id: 'out-gen',
      name: '立绘生成',
      type: 'ai.image.generate@1',
      nodeSchemaVersion: 2,
      registryVersion: 'forge-workflow-canvas-output-v1',
      inputs: [
        { id: 'prompt', name: '提示词', dataType: 'text@1' },
        { id: 'reference', name: '参考图', dataType: 'material.image@1' },
      ],
      outputs: [{ id: 'image', name: '图片', dataType: 'material.image@1' }],
      parameters: { model: 'forge-image-v1' },
    },
  ],
  edges: [
    { id: 'e1', relationType: 'data', from: { nodeId: 'in-text', portId: 'text' }, to: { nodeId: 'out-gen', portId: 'prompt' } },
    { id: 'e2', relationType: 'data', from: { nodeId: 'in-image', portId: 'image' }, to: { nodeId: 'out-gen', portId: 'reference' } },
  ],
}

const directAiWorkflow = {
  id: 'wf-direct',
  projectId: 'proj-1',
  name: '直接生成',
  revision: 1,
  schemaVersion: 2,
  createdAt: '2026-12-02T00:00:00.000Z',
  nodes: [
    {
      id: 'out-gen',
      name: '立绘生成',
      type: 'ai.image.generate@1',
      nodeSchemaVersion: 2,
      registryVersion: 'forge-workflow-canvas-output-v1',
      inputs: [
        { id: 'prompt', name: '提示词', dataType: 'text@1' },
        { id: 'reference', name: '参考图', dataType: 'material.image@1' },
      ],
      outputs: [{ id: 'image', name: '图片', dataType: 'material.image@1' }],
      parameters: { model: 'forge-image-v1' },
    },
  ],
  edges: [],
}

test('text object maps to asset.text@1 parameters and inputSettings', () => {
  const analysis = analyzeWorkflowForObject(assetBackedWorkflow, baseTextObject)
  assert.equal(analysis.inputKind, 'text')
  assert.equal(analysis.matchedInputNodeId, 'in-text')
  assert.equal(analysis.matchedAssetInputNode, true)

  const updated = applyCanvasInputToWorkflowNodes(assetBackedWorkflow.nodes, analysis, {
    text: baseTextObject.text,
  })
  const textNode = updated.find(n => n.id === 'in-text')
  assert.deepEqual(textNode.parameters, { text: baseTextObject.text })
  assert.deepEqual(textNode.inputSettings, { text: baseTextObject.text })
})

test('text object maps to direct AI node prompt parameter and CanvasInput reference', () => {
  const analysis = analyzeWorkflowForObject(directAiWorkflow, baseTextObject)
  assert.equal(analysis.inputKind, 'text')
  assert.equal(analysis.matchedInputNodeId, 'out-gen')
  assert.equal(analysis.matchedInputPortId, 'prompt')
  assert.equal(analysis.matchedAssetInputNode, false)

  const updated = applyCanvasInputToWorkflowNodes(directAiWorkflow.nodes, analysis, {
    text: baseTextObject.text,
  })
  const genNode = updated.find(n => n.id === 'out-gen')
  assert.equal(genNode.parameters.prompt, baseTextObject.text)

  const refs = buildCanvasInputReferences(baseTextObject, 'obj-out-1', 'wf-direct', analysis)
  assert.deepEqual(refs, [
    {
      objectId: 'obj-out-1',
      workflowInput: { definitionId: 'wf-direct', nodeId: 'out-gen', portId: 'prompt' },
    },
  ])
})

test('image object maps to asset.image@1 parameters, inputSettings.image, and CanvasInput reference', () => {
  const imageAsset = resolveCanvasObjectImageAsset(baseImageObject)
  assert.deepEqual(imageAsset, { assetId: 'asset-1', versionId: 'ver-1' })

  const analysis = analyzeWorkflowForObject(assetBackedWorkflow, baseImageObject)
  assert.equal(analysis.inputKind, 'image')
  assert.equal(analysis.matchedInputNodeId, 'in-image')
  assert.equal(analysis.matchedAssetInputNode, true)

  const updated = applyCanvasInputToWorkflowNodes(assetBackedWorkflow.nodes, analysis, {
    image: imageAsset,
  })
  const imgNode = updated.find(n => n.id === 'in-image')
  assert.deepEqual(imgNode.parameters, { assetId: 'asset-1', versionId: 'ver-1' })
  assert.deepEqual(imgNode.inputSettings, {
    image: { assetId: 'asset-1', versionId: 'ver-1' },
  })

  const refs = buildCanvasInputReferences(baseImageObject, 'obj-out-1', 'wf-asset', analysis)
  assert.equal(refs.length, 2)
  assert.deepEqual(refs[1], {
    objectId: 'obj-out-1',
    workflowInput: { definitionId: 'wf-asset', nodeId: 'out-gen', portId: 'reference' },
  })
})

test('image object maps to direct AI node and avoids duplicate CanvasInput references', () => {
  const imageAsset = resolveCanvasObjectImageAsset(baseImageObject)
  const analysis = analyzeWorkflowForObject(directAiWorkflow, baseImageObject)
  assert.equal(analysis.inputKind, 'image')
  assert.equal(analysis.matchedInputNodeId, 'out-gen')
  assert.equal(analysis.matchedInputPortId, 'reference')
  assert.equal(analysis.matchedAssetInputNode, false)

  const updated = applyCanvasInputToWorkflowNodes(directAiWorkflow.nodes, analysis, {
    image: imageAsset,
  })
  const genNode = updated.find(n => n.id === 'out-gen')
  assert.equal(genNode.parameters.assetId, 'asset-1')
  assert.equal(genNode.parameters.versionId, 'ver-1')

  const refs = buildCanvasInputReferences(baseImageObject, 'obj-out-1', 'wf-direct', analysis)
  const deduped = buildCanvasInputReferences(
    { ...baseImageObject, references: refs },
    'obj-out-1',
    'wf-direct',
    analysis,
  )
  assert.equal(deduped, null)
})

test('visual anchor instruction isolates style and character roles', () => {
  const styleAnchor = { id: 'anc-style', name: '暗黑奇幻厚涂', promptHint: '冷色调低饱和光影' }
  const characterAnchors = [
    { id: 'anc-char-1', name: '主角·林', promptHint: '银发高马尾、黑金披风' },
  ]

  assert.equal(
    composeVisualAnchorInstruction({ styleAnchor, characterAnchors }),
    '整体画风保持 暗黑奇幻厚涂（冷色调低饱和光影） + 角色造型参考 主角·林（银发高马尾、黑金披风）',
  )
  assert.equal(
    composeVisualAnchorInstruction({ styleAnchor, characterAnchors: [] }),
    '整体画风保持 暗黑奇幻厚涂（冷色调低饱和光影）',
  )
  assert.equal(
    composeVisualAnchorInstruction({ styleAnchor: null, characterAnchors }),
    '角色造型参考 主角·林（银发高马尾、黑金披风）',
  )
  assert.equal(
    composeVisualAnchorInstruction({ styleAnchor: null, characterAnchors: [] }),
    '',
  )
  assert.equal(composeAnchoredPrompt('森林营地', null), '森林营地')
})

test('text workflow apply injects active style and selected character anchors into asset.text@1', () => {
  const analysis = analyzeWorkflowForObject(assetBackedWorkflow, baseTextObject)
  const updated = applyCanvasInputToWorkflowNodes(assetBackedWorkflow.nodes, analysis, {
    text: baseTextObject.text,
    anchors: {
      styleAnchor: { id: 'anc-style', name: '水墨国风' },
      characterAnchors: [{ id: 'anc-char-1', name: '主角·林' }],
    },
  })
  const textNode = updated.find(n => n.id === 'in-text')
  assert.equal(
    textNode.parameters.text,
    `[整体画风保持 水墨国风 + 角色造型参考 主角·林]\n${baseTextObject.text}`,
  )
  assert.equal(textNode.inputSettings.text, textNode.parameters.text)
})

test('image workflow apply injects active anchors into output AI node prompt', () => {
  const imageAsset = resolveCanvasObjectImageAsset(baseImageObject)
  const analysis = analyzeWorkflowForObject(assetBackedWorkflow, baseImageObject)
  const updated = applyCanvasInputToWorkflowNodes(assetBackedWorkflow.nodes, analysis, {
    image: imageAsset,
    anchors: {
      styleAnchor: { id: 'anc-style', name: '像素复古' },
      characterAnchors: [],
    },
  })
  const imgNode = updated.find(n => n.id === 'in-image')
  const genNode = updated.find(n => n.id === 'out-gen')
  assert.deepEqual(imgNode.parameters, { assetId: 'asset-1', versionId: 'ver-1' })
  assert.equal(genNode.parameters.prompt, '[整体画风保持 像素复古]')
})

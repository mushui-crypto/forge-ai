import assert from 'node:assert/strict'
import test from 'node:test'
import {definitionProjection} from '../server/src/modules/workflow-projection/response.ts'
import {workflowCopyInput} from '../server/src/modules/workflow-runtime/management.ts'
import {readWorkflowDefinition,validateWorkflowDraft} from '../src/infrastructure/repository/workflow-graph.ts'
import {workflowNodeRegistry} from '../src/infrastructure/repository/workflow-node-registry.ts'
import {incompatibleInputConnections,switchInputOutput,switchInputSource,workflowInputMode,workflowInputValues} from '../src/server-mode/workflow-input-draft.ts'

const manifest=type=>workflowNodeRegistry.manifests.find(item=>item.typeId===type)
function node(id,type,parameters,name){
  const item=manifest(type)
  return {id,type,parameters,inputs:item.inputs,outputs:item.outputs,
    nodeSchemaVersion:item.nodeSchemaVersion,registryVersion:item.registryVersion,...(name?{name}:{})}
}
const image={assetId:'asset-1',versionId:'version-1'}
const text='两行输入\n第二行'
const input=node('input','asset.text@1',{text},'场景描述')
const target=node('generate','ai.image.generate@1',{model:'fixture'})
const edge={id:'wire',relationType:'data',from:{nodeId:input.id,portId:'text'},to:{nodeId:target.id,portId:'prompt'}}

test('Switching Input mode preserves identity, independent values and edges even when incompatible',()=>{
  const other=node('other','asset.text@1',{text:'第二个 Input'})
  const withImage={...switchInputSource(input,manifest('asset.image@1')),parameters:image}
  const imageEdges=switchInputOutput([edge],input,withImage)
  assert.equal(withImage.id,input.id)
  assert.equal(withImage.name,input.name)
  assert.equal(withImage.outputs[0].dataType,'material.image@1')
  assert.deepEqual(imageEdges,[{...edge,from:{...edge.from,portId:'image'}}])
  assert.deepEqual([...incompatibleInputConnections([withImage,target,other],imageEdges)],[edge.id])

  const restored=switchInputSource(withImage,manifest('asset.text@1'))
  const textEdges=switchInputOutput(imageEdges,withImage,restored)
  assert.deepEqual(restored.parameters,{text})
  assert.deepEqual(restored.inputSettings,{image})
  assert.deepEqual(workflowInputValues(other),{text:'第二个 Input'})
  assert.deepEqual(textEdges,[edge])
  assert.equal(incompatibleInputConnections([restored,target,other],textEdges).size,0)
})

test('Saved Input settings survive the authorized definition read without changing runtime parameters',()=>{
  const definition={schemaVersion:2,id:'workflow',projectId:'project',revision:1,name:'场景流程',createdAt:'2026-11-20T00:00:00Z',
    nodes:[{...input,inputSettings:{image}},target],edges:[edge]}
  assert.equal(validateWorkflowDraft(definition).structurallyValid,true)
  const parsed=readWorkflowDefinition(JSON.parse(JSON.stringify(definition)))
  assert.equal(parsed.ok,true)
  const loaded=definitionProjection(parsed.value.definition,'editor')
  assert.equal(loaded.nodes[0].name,input.name)
  assert.deepEqual(loaded.nodes[0].parameters,{text})
  assert.deepEqual(switchInputSource(loaded.nodes[0],manifest('asset.image@1')).parameters,image)
  assert.equal('nodes' in definitionProjection(definition,'viewer'),false)
  assert.deepEqual(workflowCopyInput(definition,'副本').nodes[0].inputSettings,{image})
})

test('Video and File are draft modes and preserve the saved Input on switching back',()=>{
  const edges=[edge]
  for(const previewInputMode of ['video','file']){
    const draft={...input,previewInputMode}
    assert.equal(workflowInputMode(draft),previewInputMode)
    assert.deepEqual([...incompatibleInputConnections([draft,target],edges)],[edge.id])
    const restored=switchInputSource(draft,manifest('asset.text@1'))
    assert.deepEqual(restored,input)
    assert.equal(switchInputOutput(edges,draft,restored),edges)
  }
})

test('Switching Input mode reroutes the same wire between a managed Image Output prompt and reference',()=>{
  const picture={...target,registryVersion:'fixture-canvas-output-v1',inputs:[
    ...target.inputs,{id:'reference',direction:'input',dataType:'material.image@1'},
  ]}
  const withImage=switchInputSource(input,manifest('asset.image@1'))
  const [imageWire]=switchInputOutput([edge],input,withImage,[input,picture])
  assert.deepEqual(imageWire,{...edge,from:{...edge.from,portId:'image'},to:{...edge.to,portId:'reference'}})
  assert.deepEqual(switchInputOutput([imageWire],withImage,input,[withImage,picture]),[edge])

  const occupied={...imageWire,id:'other-wire',from:{nodeId:'other',portId:'image'}}
  const [blocked,unchanged]=switchInputOutput([edge,occupied],input,withImage,[input,picture])
  assert.equal(blocked.to.portId,'prompt')
  assert.equal(unchanged,occupied)
})

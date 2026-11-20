import assert from 'node:assert/strict'
import test from 'node:test'
import {validateCanvasInputDraft,validateWorkflowDraft,validateWorkflowGraph} from '../src/infrastructure/repository/workflow-graph.ts'
import {workflowNodeRegistry} from '../src/infrastructure/repository/workflow-node-registry.ts'
import {applyConnectionChange} from '../src/services/workflow/canvas-connections.ts'

function node(id,type,parameters){
  const manifest=workflowNodeRegistry.manifests.find(item=>item.typeId===type)
  return {id,type,nodeSchemaVersion:manifest.nodeSchemaVersion,registryVersion:manifest.registryVersion,
    inputs:manifest.inputs,outputs:manifest.outputs,parameters}
}
const prompt=node('instructions','asset.text@1',{text:'Keep the silhouette'})
const image=node('instructions','asset.image@1',{assetId:'asset',versionId:'asset-v1'})
const generation=node('output','ai.image.generate@1',{model:'fixture'})
const edge={id:'original-edge',relationType:'data',from:{nodeId:prompt.id,portId:'text'},to:{nodeId:generation.id,portId:'prompt'}}
const previous={id:'test',projectId:'project',revision:1,schemaVersion:2,name:'Flow',createdAt:new Date(0).toISOString(),
  nodes:[prompt,generation],edges:[edge]}
const switched={...previous,revision:2,nodes:[image,generation],edges:[{...edge,from:{...edge.from,portId:'image'}}]}

test('retains the same existing edge on a typed Input switch while execution remains strict',()=>{
  assert.equal(validateWorkflowDraft(previous).structurallyValid,true)
  assert.equal(validateCanvasInputDraft(switched,previous).structurallyValid,true)
  assert.equal(validateWorkflowDraft(switched).structurallyValid,false)
  const runtime=validateWorkflowGraph(switched)
  assert.equal(runtime.executable,false)
  assert.ok(runtime.issues.some(issue=>issue.errorCode==='PORT_TYPE_MISMATCH'&&issue.edgeId===edge.id))
  assert.deepEqual(switched.edges[0].to,previous.edges[0].to)
  assert.equal(switched.edges[0].id,previous.edges[0].id)
  const repaired={...previous,revision:3}
  assert.equal(validateCanvasInputDraft(repaired,switched).structurallyValid,true)
})

test('rejects a new mismatch, endpoint rewiring, and invalid request shape',()=>{
  assert.equal(validateCanvasInputDraft({...switched,edges:[{...switched.edges[0],id:'new-edge'}]},previous).structurallyValid,false)
  const another=node('another-output','ai.image.generate@1',{model:'fixture'})
  const rewired={...switched,nodes:[...switched.nodes,another],edges:[{...switched.edges[0],to:{nodeId:another.id,portId:'prompt'}}]}
  assert.equal(validateCanvasInputDraft(rewired,{...previous,nodes:[...previous.nodes,another]}).structurallyValid,false)
  assert.equal(validateCanvasInputDraft({...switched,edges:null},previous).structurallyValid,false)
})

test('keeps the retained edge visible during another valid edit and allows removing it',()=>{
  const second=node('second','asset.text@1',{text:'Second prompt'})
  const another=node('another-output','ai.image.generate@1',{model:'fixture'})
  const withOtherNodes={...switched,nodes:[...switched.nodes,second,another]}
  const change={definitionId:switched.id,before:null,after:{...edge,id:'new-compatible-edge',
    from:{nodeId:second.id,portId:'text'},to:{nodeId:another.id,portId:'prompt'}}}
  const next=applyConnectionChange(withOtherNodes,change,undefined,true)
  assert.deepEqual(next.edges,[switched.edges[0],change.after])
  assert.throws(()=>applyConnectionChange(withOtherNodes,{...change,
    after:{...change.after,from:switched.edges[0].from}},undefined,true),/不兼容/)
  assert.deepEqual(applyConnectionChange(next,{definitionId:switched.id,before:switched.edges[0],after:null},undefined,true).edges,[change.after])
})

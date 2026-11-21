import test from 'node:test'
import assert from 'node:assert/strict'
import {applyWorkflowTextDrafts,workflowExecutionSources} from '../src/server-mode/workflow-execution-drafts.ts'
import {managedOutputManifest} from '../src/server-mode/workflow-editor-manifests.ts'
import {workflowNodeRole,workflowNodeTitle} from '../src/presentation/workflow-node-titles.ts'

const input=(id,text)=>({id,type:'asset.text@1',inputs:[],parameters:{text}})
const edge=(from,to,relationType='data')=>({id:`${from}-${to}`,from:{nodeId:from,portId:'text'},to:{nodeId:to,portId:'prompt'},relationType})
const graph={id:'workflow',nodes:[input('a','saved A'),input('b','saved B'),input('unrelated','saved C'),{id:'middle'},{id:'output'}],
  edges:[edge('a','middle'),edge('middle','output'),edge('b','output'),edge('unrelated','output','reference')]}
const draft=(nodeId,baseText,text,definitionId=graph.id)=>({definitionId,nodeId,baseText,text})

test('execution gathers only causal upstream sources, including dependencies, and terminates on cycles',()=>{
  assert.deepEqual([...workflowExecutionSources(graph,'output')].sort(),['a','b','middle','output'])
  const cyclic={...graph,edges:[...graph.edges,edge('output','a','dependency')]}
  assert.deepEqual([...workflowExecutionSources(cyclic,'output')].sort(),['a','b','middle','output'])
})

test("a downstream Output uses its adopted upstream result without saving that result's inputs",()=>{
  const chain={...graph,nodes:graph.nodes.map(node=>node.id==='middle'?{...node,type:'ai.text.generate@1'}:node)}
  const sources=workflowExecutionSources(chain,'output')
  assert.deepEqual([...sources].sort(),['b','middle','output'])
  const result=applyWorkflowTextDrafts(chain,[draft('a','saved A','next upstream version')],sources)
  assert.equal(result.nodes,chain.nodes)
  assert.deepEqual(result.applied,[])
})

test('a click saves all used Input drafts together while retaining unrelated and other Workflow drafts',()=>{
  const drafts=[draft('a','saved A','new A'),draft('b','saved B','new B'),draft('unrelated','saved C','new C'),draft('a','saved A','other flow','elsewhere')]
  const before=structuredClone(graph)
  const result=applyWorkflowTextDrafts(graph,drafts,workflowExecutionSources(graph,'output'))
  assert.deepEqual(result.applied,drafts.slice(0,2))
  assert.equal(result.nodes[0].parameters.text,'new A')
  assert.equal(result.nodes[1].parameters.text,'new B')
  assert.equal(result.nodes[2],graph.nodes[2])
  assert.deepEqual(graph,before)
})

test('recovery recognizes an already saved draft and rejects concurrent edits or changed input types',()=>{
  const sources=workflowExecutionSources(graph,'output')
  assert.equal(applyWorkflowTextDrafts(graph,[draft('a','old','saved A')],sources).nodes,graph.nodes)
  assert.throws(()=>applyWorkflowTextDrafts(graph,[draft('a','old','my draft')],sources),/其他位置更新/)
  const changed={...graph,nodes:graph.nodes.map(node=>node.id==='a'?{...node,type:'asset.image@1'}:node)}
  assert.throws(()=>applyWorkflowTextDrafts(changed,[draft('a','saved A','my draft')],sources),/输入类型已更新/)
})

test('new canvas Outputs select executable managed manifests and retain existing custom names',()=>{
  const manifests=[
    {typeId:'ai.text.generate@1',nodeSchemaVersion:2,registryVersion:'ordinary',executable:true,availability:'available'},
    {typeId:'ai.text.generate@1',nodeSchemaVersion:1,registryVersion:'old-canvas-output-v1',executable:true,availability:'available'},
    {typeId:'ai.text.generate@1',nodeSchemaVersion:2,registryVersion:'current-canvas-output-v1',executable:true,availability:'available'},
    {typeId:'ai.image.generate@1',nodeSchemaVersion:2,registryVersion:'disabled-canvas-output-v1',executable:false,availability:'unsupported'},
  ]
  assert.equal(managedOutputManifest(manifests,'text'),manifests[2])
  assert.equal(managedOutputManifest(manifests,'image'),undefined)
  for(const type of ['ai.text.generate@1','ai.image.generate@1','ai.image.describe@1'])assert.equal(workflowNodeRole({type}),'output')
  assert.equal(workflowNodeTitle('output','生成节点'),'Output')
  assert.equal(workflowNodeTitle('output','角色立绘'),'角色立绘')
})

test('managed Output creation keeps a canvas text source and extra instructions executable together',async()=>{
  const {captureCanvasInputs}=await import('../server/src/modules/workflow-runtime/canvas-inputs.ts')
  const {freezeCanvasOutputInputs}=await import('../server/src/modules/workflow-runtime/canvas-output-inputs.ts')
  const target={id:'output',type:'ai.text.generate@1',registryVersion:'test-canvas-output-v1',inputs:[{id:'prompt',name:'prompt',direction:'input',dataType:'text@1',required:true,multiple:true}],outputs:[]}
  const instruction={...input('instruction','Additional instruction'),outputs:[{id:'text',direction:'output',dataType:'text@1'}]}
  const definition={...graph,projectId:'project',nodes:[instruction,target],edges:[edge('instruction','output')]}
  const output={id:'canvas-output',content:{workflowBinding:{workflowDefinitionId:graph.id,definitionRevision:1,nodeId:target.id,bindingVersion:1}},references:[]}
  const source=id=>({id,revision:3,content:{text:`Canvas source ${id}`},references:[{objectId:output.id,workflowInput:{definitionId:graph.id,nodeId:target.id,portId:'prompt'}}]})
  let objects=[source('first'),source('second'),output]
  const db={query:async sql=>{
    if(sql.startsWith('SELECT payload'))return {rows:objects.map(payload=>({payload}))}
    if(sql.startsWith('SELECT revision'))return {rows:[{revision:3}]}
    assert.fail(sql)
  }}
  const frozen=await freezeCanvasOutputInputs(db,{projectId:'project',canvasId:'canvas',graph:definition,targetNodeId:target.id,selectedByNode:async()=>null})
  assert.deepEqual(frozen.map(i=>i.value),['Additional instruction','Canvas source first','Canvas source second'])
  assert.equal(frozen[1].source.kind,'canvas')
  assert.equal(frozen[1].source.objectRevision,3)
  const single={...definition,nodes:[instruction,{...target,inputs:target.inputs.map(p=>({...p,multiple:false}))}]}
  await assert.rejects(captureCanvasInputs(db,'project','canvas',single,['instruction','output']),/已有数据来源/)
  objects=[{...source('first'),references:[...source('first').references,...source('first').references]},output]
  await assert.rejects(captureCanvasInputs(db,'project','canvas',definition,['instruction','output']),/已有数据来源/)
})

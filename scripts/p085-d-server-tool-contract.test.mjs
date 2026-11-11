import assert from 'node:assert/strict'
import test from 'node:test'
import { serverPlanSchema, serverToolSchemaVersion, serverToolSchemas, validateServerAgentPlan, validateServerToolInput } from '../server/src/modules/agent-runtime/server-tool-contract.ts'
import { validateNextStepDecision } from '../server/src/modules/agent-runtime/next-step.ts'

const valid={
  'workflow.query':{resource:'definitions',id:null},
  'material.query':{materialId:null},
  'canvas_object.update':{documentId:'canvas-1',objectId:'object-1',text:'Updated',x:null,y:null,width:null,height:null},
  'asset.create':{name:'Test',type:'concept',description:'',tags:[],usage:'concept',visualStyle:'industrial',engine:null,constraints:[],materialId:'material-1'},
  'asset_version.create':{assetId:'asset-1',materialId:'material-1',changeNote:'Add test version'},
  'material_reference.create':{assetId:'asset-1',versionId:'version-1',materialId:'material-1'},
}

test('P08.5-D Server Tool Contract v1 is additive, strict, and separate from frozen P08 validation',()=>{
  assert.equal(serverToolSchemaVersion,1)
  assert.deepEqual(Object.keys(serverToolSchemas).slice(-6),['workflow.query','material.query','canvas_object.update','asset.create','asset_version.create','material_reference.create'])
  assert.deepEqual(serverPlanSchema().properties.steps.items.properties.tool.enum,Object.keys(serverToolSchemas))
  for(const [tool,input]of Object.entries(valid))assert.equal(validateServerToolInput(tool,input),true,tool)
  for(const [tool,input]of Object.entries(valid))assert.equal(validateServerToolInput(tool,{...input,projectId:'foreign-project'}),false,tool)
  assert.equal(validateServerToolInput('workflow.query',{resource:'sql',id:null}),false)
  assert.equal(validateServerToolInput('canvas_object.update',{...valid['canvas_object.update'],width:0}),false)
  assert.equal(validateServerToolInput('asset_version.create',{...valid['asset_version.create'],extra:true}),false)
  assert.equal(validateServerToolInput('sql.execute',{query:'DELETE FROM projects'}),false)
  const p08Plan={goal:'Legacy plan remains valid',steps:[{title:'Read context',tool:'project_context.get',input:'{}',dependsOn:[],expectedOutput:'Context',completionCriteria:'Read'} ,{title:'List canvases',tool:'canvas.list',input:'{}',dependsOn:[0],expectedOutput:'Canvases',completionCriteria:'Listed'}]}
  const checked=validateServerAgentPlan(p08Plan)
  assert.deepEqual(checked.steps.map(step=>step.tool),['project_context.get','canvas.list'])
  const extended=validateServerAgentPlan({goal:'Update a text object',steps:[{title:'Read',tool:'project_context.get',input:'{}',dependsOn:[],expectedOutput:'Context',completionCriteria:'Read'},{title:'Update',tool:'canvas_object.update',input:JSON.stringify(valid['canvas_object.update']),dependsOn:[0],expectedOutput:'Updated object',completionCriteria:'Saved'}]})
  assert.equal(extended.steps[1].tool,'canvas_object.update')
  assert.throws(()=>validateServerAgentPlan({ ...p08Plan,steps:[...p08Plan.steps.slice(0,1),{...p08Plan.steps[1],tool:'sql.execute'}]}),/Server Tool Registry/)
})

test('next-step selection validates extension parameters against the selected Server Tool schema',()=>{
  const step={id:'update-1',title:'Update Canvas text',tool:'canvas_object.update',input:valid['canvas_object.update'],dependsOn:[0],expectedOutput:'Updated object',completionCriteria:'Object is saved'}
  const ready=[{step,index:1}]
  assert.deepEqual(validateNextStepDecision({nextStepIndex:1,input:valid['canvas_object.update'],reason:'Update the referenced text.'},ready),{index:1,input:valid['canvas_object.update'],reason:'Update the referenced text.'})
  assert.throws(()=>validateNextStepDecision({nextStepIndex:1,input:{...valid['canvas_object.update'],projectId:'other'},reason:'scope injection'},ready),/NEXT_STEP_INVALID/)
})

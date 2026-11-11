import assert from 'node:assert/strict'
import test from 'node:test'
import { buildNextStepRequest, validateNextStepDecision } from '../server/src/modules/agent-runtime/next-step.ts'

const canvasStep={id:'canvas-1',title:'Add a project label',tool:'canvas_object.create_text',input:{documentId:'canvas-a',text:'Forge',x:10,y:20,width:120,height:40},dependsOn:[0],expectedOutput:'Canvas object',completionCriteria:'Object is saved'}
const queryStep={id:'query-1',title:'List project assets',tool:'asset.list',input:{},dependsOn:[0],expectedOutput:'Assets',completionCriteria:'List is loaded'}
const ready=[{step:canvasStep,index:1},{step:queryStep,index:2}]
const input={decisionKey:'run-1:next:0',completedSteps:[0],results:[{stepIndex:0,tool:'project_context.get',result:{project:{id:'project-a'}}}],candidates:ready.map(({step,index})=>({index,title:step.title,tool:step.tool,input:step.input,expectedOutput:step.expectedOutput,completionCriteria:step.completionCriteria}))}
test('P08.5-D next-step decision is constrained to dependency-ready registered tools and validated parameters',()=>{
  const request=buildNextStepRequest(input)
  assert.deepEqual(request.schema.properties.nextStepIndex.enum,[1,2])
  assert.equal(request.schema.properties.input.anyOf.length,2)
  assert.ok(request.context.includes('project-a'))
  const selected=validateNextStepDecision({nextStepIndex:1,input:canvasStep.input,reason:'Canvas is ready'},ready)
  assert.deepEqual(selected,{index:1,input:canvasStep.input,reason:'Canvas is ready'})
  assert.throws(()=>validateNextStepDecision({nextStepIndex:9,input:{},reason:'not ready'},ready),/NEXT_STEP_INVALID/)
  assert.throws(()=>validateNextStepDecision({nextStepIndex:1,input:{...canvasStep.input,projectId:'project-b'},reason:'scope override'},ready),/NEXT_STEP_INVALID/)
  assert.throws(()=>validateNextStepDecision({nextStepIndex:1,input:{...canvasStep.input,width:0},reason:'invalid size'},ready),/NEXT_STEP_INVALID/)
  assert.deepEqual(validateNextStepDecision({nextStepIndex:2,input:{},reason:'query'},ready),{index:2,input:{},reason:'query'})
})

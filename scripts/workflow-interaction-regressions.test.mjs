import assert from 'node:assert/strict'
import test from 'node:test'
import {workflowConnectionIssue} from '../src/server-mode/workflow-editor-connections.ts'
import {workflowNodeRegistry} from '../src/infrastructure/repository/workflow-node-registry.ts'
import {findFreeCanvasPosition,placeImageWorkflow} from '../server/src/modules/workflow-runtime/canvas-authoring.ts'
import {nextWorkflowNodeName} from '../src/presentation/workflow-node-titles.ts'
import {readWorkflowBinding} from '../src/infrastructure/repository/workflow-binding.ts'

const node=(id,type,name)=>{
  const manifest=workflowNodeRegistry.manifests.find(item=>item.typeId===type)
  assert.ok(manifest)
  return {id,type,name,nodeSchemaVersion:manifest.nodeSchemaVersion,registryVersion:manifest.registryVersion,
    inputs:manifest.inputs,outputs:manifest.outputs,parameters:type==='asset.text@1'?{text:'Keep this input'}:{}}
}
const input=node('input','asset.text@1','Custom input')
const text=node('text','ai.text.generate@1','Custom text output')
const image={...node('image','ai.image.generate@1','Custom image output'),inputs:[
  {id:'reference',name:'Reference',direction:'input',dataType:'material.image@1',required:false},
]}
const from={nodeId:input.id,portId:'text'},to={nodeId:text.id,portId:'prompt'}
const edge={id:'edge',relationType:'data',from,to}

test('connection feedback distinguishes mismatches, duplicates, occupied inputs, and cycles',()=>{
  const nodes=[input,text,image]
  assert.equal(workflowConnectionIssue(nodes,[],from,to),'')
  assert.match(workflowConnectionIssue(nodes,[],from,{nodeId:image.id,portId:'reference'}),/需要图片输入/)
  assert.match(workflowConnectionIssue(nodes,[edge],from,to),/已连接/)
  const second={...input,id:'second'}
  assert.match(workflowConnectionIssue([...nodes,second],[edge],{nodeId:'second',portId:'text'},to),/先断开/)
  const multiple={...text,inputs:text.inputs.map(port=>({...port,multiple:true}))}
  assert.equal(workflowConnectionIssue([input,second,multiple],[edge],{nodeId:'second',portId:'text'},to),'')
  const back={...edge,from:{nodeId:text.id,portId:'text'},to:{nodeId:input.id,portId:null}}
  assert.match(workflowConnectionIssue(nodes,[{...back,relationType:'dependency'}],from,to),/循环/)
  assert.equal(workflowConnectionIssue(nodes,[{...back,relationType:'reference'}],from,to),'')
  assert.match(workflowConnectionIssue(nodes,[],{nodeId:text.id,portId:'text'},to),/自身/)
  assert.match(workflowConnectionIssue([{...input,previewInputMode:'video'},text],[],from,to),/暂不可连接/)
})


test('workflow defaults use readable numbered names and avoid occupied canvas slots',()=>{
  const nodes=[
    {type:'asset.text@1',inputs:[],name:'Input 01'},
    {type:'asset.image@1',inputs:[],name:'Input 03'},
    {type:'ai.image.generate@1',inputs:[{}],name:'Output 01'},
    {type:'ai.image.generate@1',inputs:[{}],name:'Output 03'},
  ]
  assert.equal(nextWorkflowNodeName(nodes,'input'),'Input 04')
  assert.equal(nextWorkflowNodeName(nodes,'output'),'Output 04')
  const position=findFreeCanvasPosition([{position:{x:0,y:0},size:{width:100,height:100}}],{x:0,y:0},{width:100,height:100},20,120)
  assert.deepEqual(position,{x:0,y:120})
})

function fixture(){
  let definition={id:'workflow',projectId:'project',revision:1,schemaVersion:2,name:'Flow',createdAt:new Date(0).toISOString(),nodes:[input,text],edges:[edge]}
  let canvas={document:{id:'canvas',projectId:'project',revision:1,objectIds:[]},objects:[]}
  const service={
    canvas:async()=>canvas,
    workflowDefinition:async(_project,_id,revision)=>{assert.equal(revision,definition.revision);return definition},
    applyCanvas:async(_project,_canvas,revision,change)=>{
      assert.equal(revision,canvas.document.revision)
      canvas={document:{...canvas.document,revision:revision+1,objectIds:change.objectIds},objects:change.upsert}
    },
  }
  const db={query:async()=>({rows:[]})}
  return {
    get canvas(){return canvas},get definition(){return definition},
    object:id=>canvas.objects.find(object=>readWorkflowBinding(object)?.nodeId===id),
    remove(id){
      const object=this.object(id)
      assert.ok(object)
      canvas={document:{...canvas.document,revision:canvas.document.revision+1,
        objectIds:canvas.document.objectIds.filter(value=>value!==object.id)},
        objects:canvas.objects.filter(value=>value.id!==object.id)}
    },
    async save(nodes=definition.nodes){
      const previous=canvas.objects.length?definition.revision:undefined
      const next={...definition,revision:previous?previous+1:1,nodes}
      await placeImageWorkflow(service,db,workflowNodeRegistry,'project',next,'canvas',previous,canvas.document.revision,{allowInputOnly:true})
      definition=next
    },
  }
}

test('appending Outputs never restores previously deleted canvas nodes',async()=>{
  const f=fixture()
  await f.save()
  const inputId=f.object('input').id
  f.remove('text')
  for(let index=1;index<=3;index++){
    const id=`output-${index}`
    await f.save([...f.definition.nodes,{...text,id,name:`Output ${index}`}])
    assert.equal(f.canvas.objects.length,2,'only the source and the newly added Output should be present')
    assert.equal(f.object('input').id,inputId)
    assert.ok(f.object(id))
    assert.equal(new Set(f.canvas.document.objectIds).size,2)
    f.remove(id)
  }
})

test('consecutive Output additions preserve existing canvas objects',async()=>{
  const f=fixture()
  await f.save()
  for(let index=1;index<=3;index++){
    const previous=f.canvas.objects.map(object=>({id:object.id,position:object.position}))
    await f.save([...f.definition.nodes,{...text,id:`output-${index}`}])
    assert.equal(f.canvas.objects.length,2+index)
    for(const object of previous)assert.deepEqual(f.canvas.objects.find(item=>item.id===object.id)?.position,object.position)
  }
})

test('ordinary Workflow names persist on initial placement and subsequent rename without replacing results',async()=>{
  const f=fixture()
  await f.save()
  assert.equal(f.object('input').content.name,input.name)
  assert.equal(f.object('text').content.name,text.name)
  assert.equal(f.object('text').content.text,text.name)
  const before=f.object('text')
  before.content.text='User edited result'
  const renamed=f.definition.nodes.map(node=>node.id==='text'?{...node,name:'Renamed output'}:node)
  await f.save(renamed)
  const after=f.object('text')
  assert.equal(after.content.name,'Renamed output')
  assert.equal(after.content.text,'User edited result')
  assert.equal(after.id,before.id)
  assert.deepEqual(after.position,before.position)
  assert.deepEqual(after.size,before.size)
  assert.equal(f.object('input').content.text,'Keep this input')
})

test('repairs legacy generic names and placeholders while preserving independent layer names and projected output',async()=>{
  const f=fixture()
  await f.save()
  Object.assign(f.object('text').content,{name:'生成文本',text:'生成文本'})
  await f.save()
  assert.equal(f.object('text').content.name,text.name)
  assert.equal(f.object('text').content.text,text.name)
  f.object('text').content.name='Independent layer title'
  await f.save()
  assert.equal(f.object('text').content.name,'Independent layer title')
  Object.assign(f.object('text').content,{name:text.name,text:text.name,workflowOutput:{executionId:'run'}})
  await f.save(f.definition.nodes.map(node=>node.id==='text'?{...node,name:'New name'}:node))
  assert.equal(f.object('text').content.name,'New name')
  assert.equal(f.object('text').content.text,text.name)
  assert.deepEqual(f.object('text').content.workflowOutput,{executionId:'run'})
})

test('Output history keeps a compact Input provenance summary for version comparison',async()=>{
  const {canvasOutputVersionSource}=await import('../server/src/modules/workflow-runtime/canvas-output-inputs.ts')
  const source=canvasOutputVersionSource({version:1,canvasId:'canvas',instanceId:'output',nodeId:'generator',resultPortId:'text',generationType:'text',selectionRevision:2,definitionRevision:7,action:'iterate',baseResult:{executionId:'execution-123456',outputId:'result-123456'},instructionEdgeIds:['instruction-1'],inputs:[
    {portId:'prompt',value:'A quiet sea by night.',source:{kind:'definition',nodeId:'input',portId:'text',definitionRevision:7}},
    {portId:'prompt',value:'A quiet sea by night.',source:{kind:'output',instanceId:'upstream',nodeId:'upstream-output',executionId:'execution-upstream',outputId:'result-upstream',nodeRunId:'run',attempt:1,portId:'text',itemIndex:0,valueDigest:'digest',simulation:true}},
  ]},7)
  assert.equal(source?.inputRevision,7)
  assert.equal(source?.action,'iterate')
  assert.equal(source?.instructionCount,1)
  assert.equal(source?.inputs[0]?.sourceLabel,'Input 节点 input')
  assert.equal(source?.inputs[0]?.detail,'A quiet sea by night.')
  assert.match(source?.inputs[1]?.detail??'',/结果 executio/)
})

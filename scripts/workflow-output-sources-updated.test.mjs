import assert from 'node:assert/strict'
import test from 'node:test'
import {assetImageSource} from '../server/src/modules/workflow-runtime/asset-image-source.ts'
import {frozenOutputSourcesUpdated} from '../server/src/modules/workflow-runtime/canvas-output-inputs.ts'

const port = (id,direction,dataType,multiple=false) => ({id,name:id,direction,dataType,required:true,multiple})
const prompt = port('prompt','input','text@1',true)
const reference = port('reference','input','material.image@1')
const text = port('text','output','text@1')
const image = port('image','output','material.image@1')
const target = {id:'output',inputs:[prompt,reference]}
const edge = (id,nodeId,sourcePort,targetPort) => ({
  id,relationType:'data',from:{nodeId,portId:sourcePort},to:{nodeId:target.id,portId:targetPort},
})
const graph = (nodes,edges) => ({id:'definition',projectId:'project',revision:5,nodes:[...nodes,target],edges})
const snapshot = (inputs,action='generate') => ({nodeId:target.id,canvasId:'canvas',action,inputs})
const noDatabase = {query:async()=>assert.fail('A fixed Definition input should not query the database')}
const noSelection = async()=>null
const material = {kind:'material',materialId:'material',sha256:'a'.repeat(64),byteLength:100,mediaType:'image/png',simulation:false}

test('fixed Image compares the exact AssetVersion without following the Asset head',async()=>{
  const source = {kind:'asset',nodeId:'image-input',portId:image.id,assetId:'asset',versionId:'v1',definitionRevision:4}
  const link = edge('image-link',source.nodeId,image.id,reference.id)
  const run = snapshot([{edgeId:link.id,portId:reference.id,source,value:material}])
  const input = {...assetImageSource,id:source.nodeId,outputs:[image],parameters:{assetId:source.assetId,versionId:source.versionId}}
  const changed = async nodes => frozenOutputSourcesUpdated(noDatabase,run,graph(nodes,[link]),noSelection)
  assert.equal(await changed([input]),false)
  assert.equal(await changed([{...input,inputSettings:{text:'inactive'}}]),false)
  assert.equal(await changed([{...input,parameters:{...input.parameters,versionId:'v2'}}]),true)
  assert.equal(await changed([{...input,parameters:{...input.parameters,assetId:'different'}}]),true)
  assert.equal(await changed([input]),false)
})

test('consumed Text uses the provider prompt normalization and compares only its active edges',async()=>{
  const link = edge('text-link','text-input',text.id,prompt.id)
  const input = {id:link.from.nodeId,type:'asset.text@1',outputs:[text],parameters:{text:'  original  '}}
  const run = snapshot([{edgeId:link.id,portId:prompt.id,value:'original',source:{
    kind:'definition',nodeId:input.id,portId:text.id,definitionRevision:4,
  }}])
  const compare = (current,links=[link])=>frozenOutputSourcesUpdated(noDatabase,run,graph([current],links),noSelection)
  assert.equal(await compare(input),false)
  assert.equal(await compare({...input,parameters:{text:'changed'}}),true)
  assert.equal(await compare({...input,parameters:{text:'   '}}),true)
  assert.equal(await compare(input,[]),true)
  assert.equal(await compare(input,[link,edge('unconsumed-fixed','other',text.id,prompt.id)]),false)
})

test('canvas-backed Text uses linked persisted content and ignores layout revisions',async()=>{
  const link = edge('text-link','text-input',text.id,prompt.id)
  const input = {id:link.from.nodeId,type:'asset.text@1',inputs:[port('source','input','text@1')],outputs:[text]}
  const frozen = {portId:prompt.id,value:'original',source:{kind:'canvas',objectId:'layer',objectRevision:1}}
  const run = snapshot([{...frozen,edgeId:link.id}])
  const bound = nodeId => ({id:'bound-'+nodeId,content:{workflowBinding:{
    bindingVersion:1,workflowDefinitionId:'definition',definitionRevision:5,nodeId,
  }},references:[]})
  const upstream = bound(input.id)
  const layer = {id:'layer',revision:3,position:{x:410,y:560},content:{text:'original'},references:[
    {objectId:upstream.id,workflowInput:{definitionId:'definition',nodeId:input.id,portId:'source'}},
  ]}
  const compare = (objects,value=run,current=graph([input],[link])) => frozenOutputSourcesUpdated({
    query:async(sql,params)=>{
      assert.match(sql,/SELECT payload FROM canvas_objects/)
      assert.deepEqual(params,['project','canvas'])
      return {rows:objects.map(payload=>({payload}))}
    },
  },value,current,noSelection)
  assert.equal(await compare([upstream,layer]),false)
  assert.equal(await compare([upstream,{...layer,content:{text:'replacement'}}]),true)
  assert.equal(await compare([upstream,{...layer,content:{text:''}}]),true)
  assert.equal(await compare([upstream,{...layer,references:[]}]),true)
  assert.equal(await compare([layer]),true)
  assert.equal(await compare([upstream,layer]),false)

  const direct = bound(target.id)
  const directLayer = {...layer,references:[{objectId:direct.id,workflowInput:{
    definitionId:'definition',nodeId:target.id,portId:prompt.id,
  }}]}
  assert.equal(await compare([direct,directLayer],snapshot([frozen]),graph([],[])),false)
  const unconsumed = {id:'other',content:{text:'invalid image'},references:[{objectId:direct.id,workflowInput:{
    definitionId:'definition',nodeId:target.id,portId:reference.id,
  }}]}
  assert.equal(await compare([direct,directLayer,unconsumed],snapshot([frozen]),graph([],[])),false)
  assert.equal(await compare([direct],snapshot([frozen]),graph([],[])),true)
})

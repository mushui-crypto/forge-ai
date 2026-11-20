import assert from 'node:assert/strict'
import test from 'node:test'
import { workflowBindingConflict, findWorkflowNode, planWorkflowRemoval, readWorkflowBinding, withWorkflowBinding } from '../src/infrastructure/repository/workflow-binding.ts'

const object={id:'canvas-object',projectId:'p',documentId:'c',kind:'reference',position:{x:1,y:2},size:{width:10,height:10},content:{name:'Ashfall'},references:[],source:{kind:'manual'},revision:1}
const definition={id:'workflow',projectId:'p',revision:3,schemaVersion:2,name:'Private',createdAt:'2026-11-12T00:00:00Z',nodes:[{id:'node-a',type:'asset.text@1',parameters:{secret:'must-stay-in-definition'},nodeSchemaVersion:1,registryVersion:'test',inputs:[],outputs:[]}],edges:[]}

test('C01 binding stores only stable definition revision and node identity',()=>{
 const bound=withWorkflowBinding(object,{workflowDefinitionId:definition.id,definitionRevision:definition.revision,nodeId:'node-a',bindingVersion:1})
 assert.deepEqual(readWorkflowBinding(bound),{workflowDefinitionId:'workflow',definitionRevision:3,nodeId:'node-a',bindingVersion:1})
 assert.equal('parameters' in bound.content,false)
 assert.equal('edges' in bound.content,false)
 assert.equal(JSON.stringify(bound).includes('must-stay-in-definition'),false)
})

test('C01 binding reader rejects malformed or unversioned content',()=>{
 assert.equal(readWorkflowBinding({...object,content:{workflowBinding:{workflowDefinitionId:'workflow',definitionRevision:0,nodeId:'node-a',bindingVersion:1}}}),null)
 assert.equal(readWorkflowBinding({...object,content:{workflowBinding:{workflowDefinitionId:'workflow',definitionRevision:3,nodeId:'node-a',bindingVersion:2}}}),null)
})

test('C01 node resolution is fixed to the pinned Definition revision',()=>{
 assert.equal(findWorkflowNode(definition,'node-a')?.type,'asset.text@1')
 assert.equal(findWorkflowNode(definition,'missing'),null)
})

test('C01 unbinding preserves all other canvas content',()=>{
 const bound=withWorkflowBinding(object,{workflowDefinitionId:'workflow',definitionRevision:3,nodeId:'node-a',bindingVersion:1})
 const unbound=withWorkflowBinding(bound,null)
 assert.deepEqual(unbound.content,{name:'Ashfall'})
 assert.deepEqual(unbound.position,object.position)
})

test('Removing a placed Workflow deletes only its bound layers and preserves surviving layer order and asset links',()=>{
 const bind=(id,definitionId='workflow',content={})=>withWorkflowBinding({...object,id,content},
  {workflowDefinitionId:definitionId,definitionRevision:3,nodeId:id,bindingVersion:1})
 const anchor={...object,id:'outer-frame',content:{container:'frame'}}
 const first=bind('first','workflow',{container:'group',parentId:anchor.id})
 const second=bind('second','workflow',{container:'group',parentId:first.id})
 const other=bind('other','different-workflow')
 const source={...object,id:'user-source',content:{parentId:second.id,text:'参考'},references:[
  {objectId:first.id,assetId:'project-asset',versionId:'saved-version'},
  {objectId:second.id},
  {objectId:'previous-node',workflowInput:{definitionId:'workflow',nodeId:'previous-node',portId:'source'}},
  {objectId:other.id,workflowInput:{definitionId:'different-workflow',nodeId:other.id,portId:'source'}},
 ]}
 const result=planWorkflowRemoval([source,other,first,second,anchor],
  [anchor.id,first.id,second.id,source.id,other.id],'workflow')
 assert.deepEqual(result.deleteIds,[first.id,second.id])
 assert.deepEqual(result.objectIds,[anchor.id,source.id,other.id])
 assert.deepEqual(result.upsert,[{...source,content:{...source.content,parentId:anchor.id},references:[
  {assetId:'project-asset',versionId:'saved-version'},source.references[3],
 ]}])
 assert.equal(source.content.parentId,second.id)
})


test('C01 rejects mixed revisions and duplicate nodes without mutating bindings',()=>{
 const binding={workflowDefinitionId:'workflow',definitionRevision:3,nodeId:'node-a',bindingVersion:1}
 const bound=withWorkflowBinding(object,binding)
 assert.equal(workflowBindingConflict([bound],object.id,binding),null)
 assert.ok(workflowBindingConflict([bound],'another',binding))
 assert.ok(workflowBindingConflict([bound],'another',{...binding,definitionRevision:4,nodeId:'node-b'}))
 assert.ok(workflowBindingConflict([bound],object.id,{...binding,definitionRevision:4}))
 assert.equal(workflowBindingConflict([bound],'another',{...binding,nodeId:'node-b'}),null)
 assert.equal(workflowBindingConflict([],'another',binding),null)
 assert.deepEqual(readWorkflowBinding(bound),binding)
})

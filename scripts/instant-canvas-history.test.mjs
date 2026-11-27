import assert from 'node:assert/strict'
import test from 'node:test'
import {historyObjects,historyStepAllowed} from '../src/components/canvas/canvas-history.ts'
import {canvasChanges,publishedGeometryRebase} from '../src/server-mode/canvas-save-changes.ts'
import {canvasObjectView,resolveSnapshotIds} from '../src/presentation/canvas-mapper.ts'

const aliases={'draft:g':'group','draft:c':'child'}
const group={id:'draft:g',container:'group'}
const child={id:'draft:c',parentId:group.id}
const linked={id:'link',references:[{objectId:child.id,assetId:'asset'}]}
const before=[group,child,linked]
const after=[{...linked,references:[{assetId:'asset'}]}]
const deletion={before,after,deleted:[group,child]}

test('local edits step during pending writes; connection and plan history require an idle saved revision',()=>{
  for(const state of ['Unsaved','Pending','Saving','Saved','Error','Conflict','Creating']){
    for(const pending of [true,false]){
      const allowed=['Unsaved','Pending','Saving','Saved'].includes(state)
      for(const entry of [before,deletion])assert.equal(historyStepAllowed(entry,true,false,state,()=>pending),allowed)
      for(const entry of [{connection:true},{...deletion,planInverse:'inverse'}]){
        assert.equal(historyStepAllowed(entry,true,false,state,()=>pending),state==='Saved'&&!pending)
      }
      assert.equal(historyStepAllowed(before,false,false,state),false)
      assert.equal(historyStepAllowed(before,true,true,state),false)
      assert.equal(historyStepAllowed(undefined,true,false,state),false)
    }
  }
})

test('undo and redo normalize draft identity, hierarchy and object references without changing the saved history entry',()=>{
  const normalized=resolveSnapshotIds(before,aliases)
  const current=[normalized[0],...after]
  const restored=historyObjects(current,deletion,true,aliases)
  assert.deepEqual(restored.map(o=>o.id),['group','child','link'])
  assert.equal(restored[1].parentId,'group')
  assert.deepEqual(restored[2].references,[{objectId:'child',assetId:'asset'}])
  assert.deepEqual(historyObjects(restored,deletion,false,aliases),after)
  assert.deepEqual(historyObjects([],before,false,aliases),normalized)
  assert.equal(child.parentId,'draft:g')
  assert.equal(linked.references[0].objectId,'draft:c')
})


const node={id:'result',kind:'text',revision:1,position:{x:0,y:0},size:{width:120,height:40},
  source:{kind:'manual'},references:[],content:{name:'Result',generationNode:true,generationLifetime:'first'}}
const canvas=(object,revision)=>({document:{id:'canvas',projectId:'project',objectIds:[object.id],revision},objects:[object]})

test('save delta ignores preview state and JSON key order, and uses the confirmed revision',()=>{
  const base=canvas(node,7),view=canvasObjectView(node)
  const local={...view,revision:0,image:'preview',domainContent:{generationLifetime:'first',generationNode:true,name:'Result'}}
  assert.equal(canvasChanges(base,[local]),null)
  const edit=canvasChanges(base,[{...local,x:9}])
  assert.equal(edit.expectedRevision,7)
  assert.deepEqual(edit.upsert.map(o=>o.position),[{x:9,y:0}])
  assert.deepEqual(canvasChanges(base,[]).deleteIds,['result'])
})

test('publication rebase carries the generated output through queued geometry edits and rejects overlapping content edits',()=>{
  const base=canvas(node,1)
  const published={...node,revision:2,source:{kind:'task',taskRunId:'new-run'},content:{...node.content,text:'published'}}
  const fresh=canvas(published,2),conflict=Error('conflict')
  const rebase=publishedGeometryRebase(base,fresh,conflict)
  for(const x of [2,10,0]){
    const [merged]=rebase([{...canvasObjectView(node),x}])
    assert.equal(merged.text,'published')
    assert.equal(merged.x,x)
    assert.equal(merged.domainSource.taskRunId,'new-run')
  }
  assert.throws(()=>rebase([{...canvasObjectView(node),text:'another edit'}]),conflict)
  assert.throws(()=>publishedGeometryRebase(base,canvas({...published,content:{...published.content,generationLifetime:'other'}},2),conflict),conflict)
})

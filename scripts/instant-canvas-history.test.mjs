import assert from 'node:assert/strict'
import test from 'node:test'
import {historyObjects,historyStepAllowed} from '../src/components/canvas/canvas-history.ts'
import {canvasChanges,publishedGeometryRebase} from '../src/server-mode/canvas-save-changes.ts'
import {canvasObjectInput,canvasObjectView,resolveSnapshotIds} from '../src/presentation/canvas-mapper.ts'

const aliases={'draft:g':'group','draft:c':'child'}
const group={id:'draft:g',container:'group'}
const child={id:'draft:c',parentId:group.id}
const linked={id:'link',references:[{objectId:child.id,assetId:'asset'}]}
const before=[group,child,linked]
const after=[{...linked,references:[{assetId:'asset'}]}]
const deletion={before,after}

test('local edits step during pending writes; connection and plan history require an idle saved revision',()=>{
  for(const state of ['Unsaved','Pending','Saving','Saved','Error','Conflict','Creating']){
    for(const pending of [true,false]){
      const allowed=['Unsaved','Pending','Saving','Saved'].includes(state)
      for(const entry of [{before,after:before},deletion])assert.equal(historyStepAllowed(entry,true,false,state,()=>pending),allowed)
      for(const entry of [{connection:true},{...deletion,planInverse:'inverse'}]){
        assert.equal(historyStepAllowed(entry,true,false,state,()=>pending),state==='Saved'&&!pending)
      }
      assert.equal(historyStepAllowed(deletion,false,false,state),false)
      assert.equal(historyStepAllowed(deletion,true,true,state),false)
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
  assert.deepEqual(historyObjects([],{before:[],after:before},false,aliases),normalized)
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

test('a publication retry changes only locally edited axes and omits an independently moved and published neighbour',()=>{
  const a={...node,id:'a'}
  const b={...node,id:'b',position:{x:600,y:20}}
  const remote={...b,revision:3,position:{x:700,y:20},source:{kind:'task',taskRunId:'run'},content:{...b.content,text:'published text'}}
  const pair=(other,revision)=>({document:{...canvas(a,revision).document,objectIds:['a','b']},objects:[a,other]})
  const fresh=pair(remote,5),conflict=Error('overlapping geometry')
  const merge=publishedGeometryRebase(pair(b,3),fresh,conflict)
  const local=[{...canvasObjectView(a),x:1},canvasObjectView(b)]
  const merged=merge(local)
  assert.deepEqual(canvasChanges(fresh,merged).upsert.map(o=>o.id),['a'])
  assert.deepEqual(merged[1],canvasObjectView(remote))
  assert.equal(merge([local[0],{...local[1],y:21}])[1].x,700)
  assert.equal(merge([local[0],{...local[1],x:700}])[1].x,700)
  assert.throws(()=>merge([local[0],{...local[1],x:601}]),conflict)
  assert.throws(()=>merge([local[0]]),conflict)
  const edit={before:[canvasObjectView(a),local[1]],after:local}
  for(const undo of [true,false]){
    const step=historyObjects(merged,edit,undo,{})
    assert.equal(step[0].x,undo?0:1)
    assert.deepEqual(step[1],canvasObjectView(remote))
  }
})

test('history preserves unrelated order, metadata and new references while reversing one edit',()=>{
  const a={id:'a',domainContent:{binding:1},references:[{assetId:'first'}]},b={id:'b'},c={id:'c'},d={id:'d'}
  const edited={...a,domainContent:{binding:2},references:[{assetId:'second'}]}
  const entry={before:[a,b,c,d],after:[b,edited,c,d]}
  const remote={...edited,domainContent:{binding:2,output:'new'},references:[...edited.references,{assetId:'remote'}]}
  const current=[d,b,remote,c]
  const undone=historyObjects(current,entry,true,{})
  assert.deepEqual(undone.map(o=>o.id),['d','a','b','c'])
  assert.deepEqual(undone[1].domainContent,{binding:1,output:'new'})
  assert.deepEqual(undone[1].references,[{assetId:'remote'},{assetId:'first'}])
})


test('history restores omitted content fields after acknowledgement and retains published fields',()=>{
  const before=canvasObjectView(node)
  const options={hidden:true,locked:true,rotation:90,flippedX:true,flippedY:true,container:'frame',
    textMode:'canvas',textPurpose:'story',textAlign:'right',textSizing:'fixed',textBackground:null,
    textFontSize:24,textFont:'mono',textLineHeight:32,textLetterSpacing:1,textVerticalAlign:'bottom',
    textFontWeight:'bold',textFillColor:'#123456',textFillOpacity:50,textFillHidden:true,textFillRemoved:true,
    imageFillMode:'crop',imageCrop:{x:0,y:0,width:.5,height:.5,aspect:1},imageRatioLocked:true,imageTileX:3,imageTileY:2,
    shape:'pen',shapeFill:'#123456',shapeFillOpacity:50,shapeStroke:'#ffffff',shapeStrokeWidth:1,cornerRadius:2,
    pathPoints:[{x:0,y:1}],fillHidden:true,fillRemoved:true,strokeHidden:true,strokeRemoved:true,strokeOpacity:40,strokePosition:'inside'}
  const published={text:'new output',material:{id:'published',uri:'published-image'},source:'published',unmapped:{v:2}}
  const after={...before,...options},entry={before:[before],after:[after]}
  const stored={...node,...canvasObjectInput(after),revision:2,source:{kind:'task',taskRunId:'new-run'}}
  for(const [field,value] of Object.entries(options))assert.deepEqual(stored.content[field],value,field)
  stored.content={...stored.content,...published}
  const [undone]=historyObjects([canvasObjectView(stored)],entry,true,{})
  const content=canvasObjectInput(undone).content
  const retained=Object.keys(options).filter(key=>Object.hasOwn(content,key))
  assert.deepEqual(retained,[])
  assert.deepEqual(content,{...canvasObjectInput(before).content,...published})
  assert.deepEqual(undone.domainSource,stored.source)
  const [redone]=historyObjects([canvasObjectView({...stored,content})],entry,false,{})
  assert.deepEqual(canvasObjectInput(redone).content,stored.content)
})

test('undo removes newly assigned text, game, source and material fields from saved content',()=>{
  const before=canvasObjectView(node)
  const fields={text:'note',gameHtml:'<main></main>',source:'local',material:{id:'image'}}
  const after={...before,...fields},entry={before:[before],after:[after]}
  const stored={...node,...canvasObjectInput(after)}
  for(const [field,value] of Object.entries(fields))assert.deepEqual(stored.content[field],value)
  const [undone]=historyObjects([canvasObjectView(stored)],entry,true,{})
  assert.deepEqual(canvasObjectInput(undone).content,canvasObjectInput(before).content)
  const [redone]=historyObjects([undone],entry,false,{})
  assert.deepEqual(canvasObjectInput(redone).content,stored.content)
})

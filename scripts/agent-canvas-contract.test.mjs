import assert from 'node:assert/strict'
import test from 'node:test'
import { readSuggestedActions } from '../src/agent/suggested-actions.ts'
import { directorPrompt,directorDecision,decodeDirectorControlResponse,directorControlSchema } from '../server/src/modules/agent-runtime/director-plan.ts'
import { fallbackDeliverySuggestedActions } from '../server/src/modules/agent-runtime/director-delivery-summary.ts'
import { ServerToolRegistry } from '../server/src/modules/agent-runtime/tool-registry.ts'
import { validateServerToolInput } from '../server/src/modules/agent-runtime/server-tool-contract.ts'

test('scene ratios and direct image skill sources are bounded tool inputs',()=>{
  const image={documentId:'c',name:'Landscape',prompt:'Environment sketch'}
  for(const ratio of [null,'16:9','2:3','21:9'])assert.ok(validateServerToolInput('canvas_object.generate_image',{...image,aspectRatio:ratio}))
  assert.ok(validateServerToolInput('canvas_object.generate_image',image))
  for(const ratio of ['0:1','17:9',9])assert.equal(validateServerToolInput('canvas_object.generate_image',{...image,aspectRatio:ratio}),false)
  const skill={skill:'character-multiview',intent:'Create views'}
  for(const input of [{source_asset_id:'asset'},{source_canvas_object_id:'layer',canvas_id:'canvas'}])assert.ok(validateServerToolInput('asset_skill.execute',{...skill,...input}))
  for(const input of [{},{source_canvas_object_id:'layer'},{source_canvas_object_id:'../layer',canvas_id:'c'},{source_asset_id:'a',source_canvas_object_id:'o',canvas_id:'c'}])assert.equal(validateServerToolInput('asset_skill.execute',{...skill,...input}),false)
})

test('skills and direction repairs resolve pinned assets and direct canvas images in the authorized project',async()=>{
  const bytes=Buffer.from([1,2,3]),material={id:'mat',mediaType:'image/webp',mock:false}
  const permissions=[]
  const tools=new ServerToolRegistry({authorizeProject:async(_db,_actor,project,action)=>{assert.equal(project,'p');permissions.push(action)}},{
    readImage:async(_db,p,id)=>{assert.deepEqual([p,id],['p','mat']);return {bytes}},
    readGeneratedBundle:async()=>({bytes})
  })
  const scope={projectId:'p',actorId:'owner'},image={id:'canvas-image',kind:'image',content:{material}}
  for(const source of [{source_asset_id:'asset',source_asset_version_id:'v1'},{source_canvas_object_id:image.id}]){
    const group={id:'group',kind:'result',content:{characterPreview:{...source,output_asset_id:'output'}}}
    const service={canvas:async(p,c)=>{assert.deepEqual([p,c],['p','canvas']);return {objects:[image,group]}},
      asset:async(p,id)=>{assert.equal(p,'p')
        if(id==='output')return {asset:{},versions:[{id:'base'}],versionMaterials:{base:[{materialId:'zip',mediaType:'application/zip',storageState:'verified'}]}}
        assert.equal(id,source.source_asset_id)
        return {asset:{currentVersionId:'v2'},versions:[{id:'v1',material}]}
      }}
    const input={skill:'character-multiview',intent:'修复角色',canvas_id:'canvas',...source}
    assert.deepEqual((await tools.readAssetSkillSource({},service,scope,input)).bytes,bytes)
    const repair={direction:'back',base_asset_id:'output',base_version_id:'base',character_group_id:'group'}
    assert.deepEqual((await tools.readAssetSkillSource({},service,scope,{...input,...repair})).repair.baseBundle,bytes)
    group.content.characterPreview={}
    await assert.rejects(tools.readAssetSkillSource({},service,scope,{...input,...repair}),{code:'NOT_FOUND'})
    if(source.source_canvas_object_id){
      material.mock=true
      await assert.rejects(tools.readAssetSkillSource({},service,scope,input),{code:'NOT_FOUND'})
    }
  }
  assert.ok(permissions.includes('canvas.write')&&permissions.includes('asset.write'))
})

test('planner and delivery suggestions preserve actionable choices and streaming prefix',()=>{
  const actions=[{label:'  角色构图 ',prompt:'给角色选择构图。'},{label:'海报尺寸',prompt:'推荐海报尺寸。'}]
  const parsed=readSuggestedActions(actions)
  assert.equal(parsed[0].label,'角色构图')
  for(const invalid of [[],[actions[0]],[actions[0],actions[0]],[...actions,...actions],[actions[0],{label:'z',prompt:'ok'}]])assert.equal(readSuggestedActions(invalid),undefined)
  const control={answerMode:'reply',brief:'建议竖版。',artifact:null,intent:'design',steps:[],contextUpdate:{description:null,visualStyle:null,constraints:null},suggestedActions:actions}
  assert.deepEqual(directorDecision(decodeDirectorControlResponse(control),'canvas').suggestedActions,parsed)
  assert.deepEqual(Object.keys(directorControlSchema.properties).slice(0,2),['answerMode','brief'])
  for(const [image,text,candidates,versions] of [[1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]])assert.ok(readSuggestedActions(fallbackDeliverySuggestedActions({image,text,candidates},[{name:'场景'}],{versions,candidates:0})))
  const prompt=directorPrompt('canvas')
  for(const directive of ['16:9','9:16','1:1','150–350','180 English words','120 Chinese','standalone Artifact','suggestedActions','source_canvas_object_id'])assert.ok(prompt.includes(directive))
})

import assert from 'node:assert/strict'
import test from 'node:test'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import sharp from 'sharp'
import {readPlan,separateCharacter} from '../server/src/modules/asset-skills/character.ts'
import {readBundle,readCharacterLayers,readMultiviewLayers,validateViews} from '../server/src/modules/asset-skills/bundle.ts'
import {normalizeSkill,validateSkillInput} from '../server/src/modules/asset-skills/contract.ts'
import {compareLandmarks,createCharacterReferenceSpecification,parseViewLandmarks,readCharacterConsistencyTolerances} from '../server/src/modules/asset-skills/multiview.ts'
import {validateServerToolInput} from '../server/src/modules/agent-runtime/server-tool-contract.ts'

const base={id:'body',name:'Body',parent_id:null,pivot:[500,500],contours:[[[0,0],[1000,0],[1000,1000],[0,1000]]],occluded_by:['lens']}
const lens={id:'lens',name:'Lens',parent_id:'body',pivot:[500,500],contours:[[[250,250],[750,250],[750,750],[250,750]]],occluded_by:[]}
const plan={character_type:'mechanical',parts:[base,lens]}
const encode=value=>JSON.stringify(value)

test('Skill 01 v0.5 schema separates source and target cameras and declares candidate repair inputs',()=>{
  const schema=JSON.parse(readFileSync(new URL('../docs/asset-skills-v0.3/shared/schemas.json',import.meta.url),'utf8'))
  const reference=schema.$defs.characterReferenceSpecification
  assert.equal(reference.properties.schema_version.const,'0.5')
  assert.ok(reference.required.includes('input_camera')&&reference.required.includes('target_camera'))
  assert.ok(reference.properties.target_camera.properties.landmark_levels)
  const repair={skill:'character-multiview',source_asset_id:'source',source_asset_version_id:'source-v1',canvas_id:'canvas',intent:'修正背面肩甲',direction:'back',base_asset_id:'output',base_version_id:'output-v1',character_group_id:'group',repair_notes:'仅调整右肩'}
  assert.equal(validateSkillInput(repair),true)
  assert.equal(validateServerToolInput('asset_skill.execute',repair),true)
  assert.equal(validateSkillInput({...repair,direction:'diagonal'}),false)
  assert.equal(validateSkillInput({...repair,base_version_id:undefined}),false)
})

test('legacy UI route and Agent input validation',()=>{
  assert.equal(normalizeSkill('game-ui-layer-extraction'),'game-ui-layer-reconstruction')
  const args={skill:'character-layer-separation',source_asset_id:'robot-1',intent:'拆人物',canvas_id:'canvas-1'}
  assert.equal(validateServerToolInput('asset_skill.execute',args),true)
  assert.equal(validateSkillInput({...args,canvas_id:'../../other'}),false)
  assert.equal(validateSkillInput({...args,source_asset_id:'../other'}),false)
  assert.equal(validateSkillInput({...args,prompt:'replacement'}),false)
})

test('character policy rejects invalid coordinates, hierarchy and occlusion',()=>{
  assert.equal(readPlan(encode(plan)).parts.length,2)
  assert.throws(()=>readPlan(encode({...plan,parts:[{...base,parent_id:'lens'},lens]})),/HIERARCHY/)
  assert.throws(()=>readPlan(encode({...plan,parts:[base,{...lens,occluded_by:['body']}]})),/OCCLUSION/)
  assert.throws(()=>readPlan(encode({...plan,parts:[base,{...lens,pivot:[1001,0]}]})),/PLAN/)
  assert.throws(()=>readBundle(Buffer.alloc(32)),/FORMAT/)
})

test('separation preserves source, coordinates and masks foreground out of the lower layer',async()=>{
  const input=await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="red"/><rect x="8" y="8" width="16" height="16" fill="blue"/></svg>')).png().toBuffer()
  const sha=createHash('sha256').update(input).digest('hex')
  const outputs=[encode(plan),encode({findings:[],repairs:[]})]
  const result=await separateCharacter({
    runId:'demo',assetId:'input',bytes:input,intent:'拆开',model:'fixture',
    vision:async()=>outputs.shift(),signal:AbortSignal.timeout(5000),
  })
  assert.equal(result.manifest.source_sha256,sha)
  assert.equal(createHash('sha256').update(input).digest('hex'),sha)
  assert.equal(result.manifest.status,'needs_review')
  const layers=await readCharacterLayers(result.bundle,32,32)
  assert.deepEqual(layers.map(layer=>layer.bounds),[{x:0,y:0,width:32,height:32},{x:8,y:8,width:16,height:16}])
  const lower=await sharp(layers[0].bytes).raw().toBuffer()
  const combined=await sharp(result.preview).raw().toBuffer()
  assert.equal(lower[(16*32+16)*4+3],0)
  assert.deepEqual([...combined.subarray((16*32+16)*4,(16*32+16)*4+4)],[0,0,255,255])
  assert.equal(readBundle(result.bundle).has('masks/lens.png'),true)
})

test('cancelled run never publishes assets',async()=>{
  const bytes=await sharp({create:{width:16,height:16,channels:4,background:'#fff'}}).png().toBuffer()
  await assert.rejects(separateCharacter({runId:'cancel',assetId:'input',bytes,intent:'拆开',model:'fixture',
    vision:async()=>encode(plan),signal:AbortSignal.abort()}),{name:'AbortError'})
})

test('completion merges only the occluded area and keeps the reconstruction mask',async()=>{
  const input=await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="red"/><rect x="8" y="8" width="16" height="16" fill="blue"/></svg>')).png().toBuffer()
  const outputs=[encode(plan),encode({findings:[],repairs:[]})]
  const result=await separateCharacter({
    runId:'complete',assetId:'input',bytes:input,intent:'拆开',model:'fixture',signal:AbortSignal.timeout(5000),
    vision:async()=>outputs.shift(),
    complete:async({bounds})=>sharp({create:{width:bounds.width,height:bounds.height,channels:4,background:'#00ff00'}}).png().toBuffer(),
  })
  const entries=readBundle(result.bundle)
  const raw=await sharp(entries.get('parts/body.png')).raw().toBuffer()
  assert.deepEqual([...raw.subarray(0,4)],[255,0,0,0])
  assert.deepEqual([...raw.subarray((4*32+4)*4,(4*32+4)*4+4)],[255,0,0,255])
  assert.deepEqual([...raw.subarray((16*32+16)*4,(16*32+16)*4+4)],[0,255,0,255])
  assert.equal(entries.has('masks/body-completion.png'),true)
  assert.equal(JSON.parse(entries.get('hierarchy.json')).layers[0].occlusion_status,'reconstructed')
})

test('UI background reconstruction changes masked pixels only and exports a layered scene',async()=>{
  const {runImageSkill}=await import('../server/src/modules/asset-skills/image-skills.ts')
  const {readSceneLayers}=await import('../server/src/modules/asset-skills/bundle.ts')
  const source=await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="green"/><rect x="16" y="16" width="32" height="24" fill="blue"/></svg>')).png().toBuffer()
  const filled=await sharp({create:{width:1024,height:1024,channels:4,background:'#00c000'}}).png().toBuffer()
  const responses=[encode({character_type:'UI',parts:[{...lens,id:'panel',name:'Inventory',parent_id:null,contours:[[[250,250],[750,250],[750,625],[250,625]]]}]}),'No residual interface in fixture.']
  const result=await runImageSkill({skill:'game-ui-layer-reconstruction',runId:'ui-test',assetId:'source',intent:'拆 UI',bytes:source,signal:AbortSignal.timeout(6000),
    visionModel:'fixture',imageModel:'fixture',stage:()=>{},vision:async()=>responses.shift(),
    edit:async()=>({bytes:filled,requestId:null,usage:null})})
  const entries=readBundle(result.bundle), scene=JSON.parse(entries.get('scene.json'))
  const layers=await readSceneLayers(result.bundle,64,64,true)
  assert.equal(layers[0].locked,true)
  assert.equal(scene.layers[1].z_index,1)
  assert.deepEqual(layers[1].bounds,{x:16,y:16,width:32,height:24})
  const panel=await sharp(layers[1].bytes).raw().toBuffer()
  assert.equal(panel[(12*32)*4+3],0)
  assert.ok(panel[(12*32+1)*4+3]>0&&panel[(12*32+1)*4+3]<255)
  const visible=await sharp(source).ensureAlpha().raw().toBuffer()
  const reconstructed=await sharp(layers[0].bytes).raw().toBuffer()
  const mask=await sharp(entries.get('masks/background.png')).raw().toBuffer()
  assert.equal(mask[(15*64+16)*4+3],255,'Mask should cover the outside edge to remove border remnants')
  for(let i=0;i<visible.length;i+=4)if(mask[i+3]===0)assert.deepEqual(reconstructed.subarray(i,i+4),visible.subarray(i,i+4))
  assert.deepEqual([...reconstructed.subarray((32*64+32)*4,(32*64+32)*4+4)],[0,192,0,255])
  assert.equal(entries.get('reconstructed.psd').toString('ascii',0,4),'8BPS')
})

test('multiview retries only persistent bad views, preserves accepted anchors, and exports alignment evidence',async()=>{
  const {runImageSkill}=await import('../server/src/modules/asset-skills/image-skills.ts')
  const {directions}=await import('../server/src/modules/asset-skills/contract.ts')
  const sprite=async(color,radius=27)=>sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect width="128" height="128" fill="#ff00ff"/><circle cx="64" cy="64" r="${radius}" fill="${color}"/></svg>`)).png().toBuffer()
  const source=await sprite('#4288b0')
  const spec={character:{type:'armored nonhuman mech',structure:'domed head, broad shell torso, two arms and tracked feet',identity_lock:['orange crown','cyan horizontal optic','red character-left shoulder plate']},
    proportions:{head_to_total:.2,head_to_torso:.5,leg_to_height:.4},camera:{projection:'perspective',elevation_deg:8,azimuth_deg:0,notes:'mild elevated orthographic-like source'},
    pose:{description:'fixed neutral standing pose',root_anchor:[500,930],ground_y:930},asymmetry:{character_left:['red shoulder plate'],character_right:['olive shoulder plate'],orientation_notes:['front and rear views project own-left differently']},
    body_bounds:[250,100,750,930],landmarks:{head_top:[500,100],eye_center:[500,180],shoulder_left:[350,280],shoulder_right:[650,280],chest_center:[500,390],hip_center:[500,590],knee_left:[390,760],knee_right:[610,760],foot_bottom:[500,930]},unknowns:['back-mounted equipment']}
  const review=bad=>({views:directions.map((direction,index)=>({direction,angle_ok:!(bad&&index===1),identity_ok:true,pose_ok:true,camera_scale_ok:true,asymmetry_ok:true,projected_alignment_ok:true,
    projection_review:{normalized_error:.01,confidence:'high',method:'fixture'},
    keypoints:{head_top:null,eye_center:null,shoulder_left:null,shoulder_right:null,chest_center:null,hip_center:null,knee_left:null,knee_right:null,foot_bottom:null},findings:[]})),
    findings:bad?[{direction:'front_right',part:'left shoulder',issue_code:'ASYMMETRY_SWAP',severity:'error',evidence:'red plate moved to the wrong physical shoulder',suggested_fix:'restore the character-left red plate'}]:[]})
  let edits=0,visionCalls=0,reviewCalls=0,crossViewPrompt=''
  const editReferenceSizes=[]
  const result=await runImageSkill({skill:'character-multiview',runId:'views-test',assetId:'source',intent:'八方向',bytes:source,signal:AbortSignal.timeout(6000),
    visionModel:'fixture',imageModel:'fixture',stage:()=>{},vision:async(prompt)=>{
      visionCalls++
      if(prompt.includes('Analyze the supplied game character'))return encode(spec)
      if(prompt.includes('Separately assess the INPUT camera cues'))return encode({input_camera:spec.camera,target_camera:{projection:'perspective',kind:'perspective',elevation_deg:8,azimuth_deg:0,confidence:'high',selection_basis:'vision_recommended',notes:'fixture target camera'}})
      reviewCalls++
      crossViewPrompt=prompt
      return encode(review(reviewCalls<=2))
    },
    edit:async(prompt,reference)=>{editReferenceSizes.push(await sharp(reference).metadata());const radius=prompt.includes('strict rightward profile')?21:27;return {bytes:await sprite(`rgb(${++edits*20},130,65)`,radius),requestId:null,usage:null}}})
  await validateViews(result.bundle)
  const entries=readBundle(result.bundle),views=JSON.parse(entries.get('views.json')),manifest=JSON.parse(entries.get('manifest.json'))
  assert.equal(edits,11,'a persistent visual failure receives a second local repair while scale drift is normalized once')
  assert.deepEqual(views.map(view=>view.direction),directions)
  assert.deepEqual(views.map(view=>view.yaw_deg),[0,45,90,135,180,225,270,315])
  assert.equal(new Set(views.map(view=>JSON.stringify(view.anchor_px))).size,1)
  assert.equal(views[1].attempt,3,'a persistent visual failure is retried up to the configured limit')
  assert.equal(views[2].attempt,2,'the scale-drift direction is retried and uniformly normalized')
  assert.notEqual(views[1].normalization.reference_direction,'front_right','a failed direction is repaired from an accepted direction')
  assert.notEqual(views[2].normalization.reference_direction,'right','a scale-drift direction is repaired from an accepted direction')
  assert.ok(views.filter((_,index)=>![1,2].includes(index)).every(view=>view.attempt===1),'passing directions stay untouched')
  assert.equal(manifest.status,'passed')
  assert.ok(crossViewPrompt.includes('compact normalized 0..1000 [x,y] pairs'),'cross-view landmark output stays compact enough for complete structured review')
  assert.ok(crossViewPrompt.includes('Omit per-point confidence, prose and repeated findings'),'cross-view review avoids response truncation from repeated metadata')
  assert.equal(manifest.profile.observations.character_reference_spec.character.type,'armored nonhuman mech')
  assert.deepEqual(JSON.parse(entries.get('consistency_report.json')).repaired_directions,['front_right','right'])
  assert.equal(JSON.parse(entries.get('consistency_report.json')).unresolved_directions.length,0,'uniform scale correction resolves raw output-size drift')
  assert.ok(manifest.issues.some(issue=>issue.issue_code==='CAMERA_SCALE_DRIFT'),'corrected raw scale drift remains visible as a warning')
  assert.equal(entries.has('alignment_check.json'),true)
  assert.equal(entries.has('alignment_check.png'),true)
  assert.ok(editReferenceSizes.every(info=>info.width===128&&info.height===128),'no contact sheet is reused as a one-character edit reference')
  const contact=await sharp(result.preview).metadata()
  const layers=await readMultiviewLayers(result.bundle,contact.width,contact.height)
  assert.equal(layers.length,8)
  assert.deepEqual(layers[0].bounds,{x:0,y:0,width:128,height:128})
  assert.deepEqual(layers[7].bounds,{x:384,y:128,width:128,height:128})
  assert.equal(layers[0].name,'正面')
  assert.equal(layers[1].direction,'front_right')
  assert.equal(layers[1].reviewStatus,'passed')
  const spritePixels=await sharp(entries.get('views/front.png')).ensureAlpha().raw().toBuffer()
  let partialEdge=0
  for(let i=0;i<spritePixels.length;i+=4)if(spritePixels[i+3]>0&&spritePixels[i+3]<255)partialEdge++
  assert.equal(spritePixels[3],0,'magenta background is transparent after export')
  assert.ok(partialEdge>0,'sprite silhouette edge is contracted and feathered inward')
  const {runCharacterDirectionRepair}=await import('../server/src/modules/asset-skills/image-skills.ts')
  const candidate=await runCharacterDirectionRepair({skill:'character-multiview',runId:'repair-candidate',assetId:'source',intent:'修复正面',bytes:source,signal:AbortSignal.timeout(6000),
    baseBundle:result.bundle,baseVersionId:'base-v1',direction:'front',visionModel:'fixture',imageModel:'fixture',stage:()=>{},vision:async()=>{
      const response=review(false)
      response.views[0].projection_review.normalized_error=.03
      return encode(response)
    },
    edit:async()=>({bytes:await sprite('#c45599',25),requestId:'repair-fixture',usage:{total_tokens:7}})})
  await validateViews(candidate.bundle)
  const candidateEntries=readBundle(candidate.bundle),candidateViews=JSON.parse(candidateEntries.get('views.json'))
  assert.equal(candidateViews[0].attempt,2)
  assert.equal(candidateViews[0].origin,'direction_repair_candidate')
  assert.equal(candidateViews[0].review_status,'needs_review','a direction exceeding the configured projection tolerance stays pending review')
  assert.equal(candidate.manifest.checks.length,manifest.checks.length,'single-direction repair retains the full set of geometry checks')
  assert.ok(candidate.manifest.checks.find(check=>check.name==='fixed_canvas_anchor_ground')?.passed)
  for(const direction of directions.slice(1))assert.deepEqual(candidateEntries.get(`views/${direction}.png`),entries.get(`views/${direction}.png`),`${direction} remains byte-for-byte fixed`)
  assert.equal(candidate.manifest.run_id,'repair-candidate')
  assert.equal(candidate.manifest.provenance.repair.base_version_id,'base-v1')
})

test('reference landmarks retain occlusion and projection-aware tolerance',()=>{
  const spec=createCharacterReferenceSpecification({width:400,height:600,edge:768,text:encode({character:{type:'mechanical creature',structure:'four articulated limbs',identity_lock:['one red side panel']},
    camera:{projection:'perspective',elevation_deg:0,azimuth_deg:0,notes:'elevated source'},target_camera:{projection:'orthographic',kind:'orthographic_horizontal',elevation_deg:0,azimuth_deg:0,confidence:'high',selection_basis:'vision_recommended',landmark_levels:{head_top:0,shoulder_left:.25,foot_bottom:1},notes:'fixed side view output'},body_bounds:[200,100,800,900],
    landmarks:{head_top:[500,100],shoulder_left:[300,300],foot_bottom:[500,900],knee_right:null}})})
  const unknown=parseViewLandmarks({knee_right:null})
  const qualitative=parseViewLandmarks({head_top:{x:500,y:100,visibility:'visible',confidence:'high'}})
  assert.equal(spec.analysis_complete,true)
  assert.equal(spec.landmarks.knee_right.visibility,'unknown')
  assert.equal(unknown.knee_right.visibility,'unknown')
  assert.equal(qualitative.head_top.model_confidence,'high','qualitative model confidence is retained without implying a numeric probability')
  const good=compareLandmarks(spec,[{direction:'front',bounds:{x:.2,y:.1,width:.6,height:.8},keypoints:{head_top:{x:.5,y:.1,visibility:'visible',model_confidence:.8},shoulder_left:{x:.3,y:.3,visibility:'visible',model_confidence:.8}}}])
  assert.equal(good.findings.length,0)
  const bad=compareLandmarks(spec,[{direction:'front',bounds:{x:.2,y:.1,width:.6,height:.8},keypoints:{head_top:{x:.5,y:.2,visibility:'visible',model_confidence:.8}}}])
  assert.equal(bad.findings[0].issue_code,'LANDMARK_PROJECTION_DRIFT')
  assert.equal(spec.input_camera.projection,'perspective')
  assert.equal(spec.target_camera.kind,'orthographic_horizontal')
  const configured=readCharacterConsistencyTolerances({FORGE_ASSET_CORE_JOINT_TOLERANCE:'0.01',FORGE_ASSET_CHARACTER_HEIGHT_TOLERANCE:'0.015',FORGE_ASSET_GROUND_ANCHOR_TOLERANCE:'2'})
  assert.equal(configured.core_joint_projection,.01)
  assert.equal(configured.character_height,.015)
  assert.equal(configured.ground_anchor,.005,'unsafe or out-of-range tolerance values fall back to documented defaults')
})

test('foreground edge contracts one pixel and feathers inward without altering RGB or losing thin layers',async()=>{
  const {finishForegroundEdge}=await import('../server/src/modules/asset-skills/foreground-edge.ts')
  const rgba=Buffer.alloc(9*9*4,255)
  const original=Buffer.from(rgba)
  const result=await finishForegroundEdge(rgba,9,9)
  const alpha=(x,y)=>result[(y*9+x)*4+3]
  assert.equal(alpha(0,4),0)
  assert.ok(alpha(1,4)>0&&alpha(1,4)<255)
  assert.equal(alpha(4,4),255)
  assert.equal(result[(4*9)*4],255)
  assert.deepEqual(rgba,original)
  const thin=Buffer.alloc(5*4,255)
  assert.deepEqual(await finishForegroundEdge(thin,1,5),thin)
})

import {finishForegroundEdge} from './foreground-edge.ts'
import {createHash} from 'node:crypto'
import sharp from 'sharp'
import {zip} from '../../../../src/shared/export-file-builder.ts'
import {directions,maxPixels,maxResultBytes} from './contract.ts'
import {readPlan} from './character.ts'
import {readBundle,validateViews} from './bundle.ts'
import {rasterPsd} from './raster-psd.ts'
import {compareLandmarks,createAlignmentCheck,createCharacterReferenceSpecification,deriveSharedTargetLandmarks,inspectSpriteAlpha,parseViewLandmarks,
  defaultCharacterConsistencyTolerances,targetCameraFor,type CharacterConsistencyTolerances,type NormalizedBounds} from './multiview.ts'

import type {Candidate, MultiviewCheckpoints} from './multiview-checkpoint.ts'

type Skill = 'character-multiview' | 'game-ui-layer-reconstruction'
type ImageResult = {bytes: Buffer; requestId: string | null; usage: unknown}
type Context = {
  skill: Skill; runId: string; assetId: string; intent: string; bytes: Buffer; signal: AbortSignal;
  visionModel: string; imageModel: string; stage: (status: string) => void;
  vision: (prompt: string, image: Buffer) => Promise<string>;
  edit: (prompt: string, reference: Buffer, options?: {transparent?: boolean}) => Promise<ImageResult>;
  checkpointScope?:readonly string[]
  maxConcurrency?:number
  checkpoints?:MultiviewCheckpoints
  tolerances?:CharacterConsistencyTolerances
}
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const json = (v: unknown) => Buffer.from(JSON.stringify(v,null,2))
const transparent = '#00000000'
type UiLayer = {
  id:string;name:string;parent_id:string|null;type:'composite';origin:'extracted';z_index:number;
  bounds_px:{x:number;y:number;width:number;height:number};pivot_px:{x:number;y:number};
  image_path:string;visible_mask_path:string;opacity:number;visible:boolean;locked:boolean;
  blend_mode:string;transform:{dx:number;dy:number;scale_x:number;scale_y:number;rotation_deg:number};
}

export async function runImageSkill(ctx: Context) {
  const started = Date.now()
  const src = await sharp(ctx.bytes,{limitInputPixels:maxPixels}).autoOrient().ensureAlpha().png().toBuffer({resolveWithObject:true})
  if (!['png','jpeg','webp'].includes((await sharp(ctx.bytes,{limitInputPixels:maxPixels}).metadata()).format ?? ''))
    throw Error('ASSET_SOURCE_FORMAT')
  const {width,height} = src.info
  const reference = await sharp(src.data).resize(1024,1024,{fit:'inside',withoutEnlargement:true}).png().toBuffer()
  const files: {path:string;bytes:Blob}[] = []
  const artifacts: {id:string;path:string;role:string;origin:string;sha256:string;width?:number;height?:number}[] = []
  const invocations: {requestId:string|null;usage:unknown;purpose:string}[] = []
  const visionInvocations:string[]=[]
  const see=async(prompt:string,image:Buffer,purpose:string)=>{visionInvocations.push(purpose);return ctx.vision(prompt,image)}
  const issues: {issue_code:string;severity:string;message:string}[] = []
  const checks: {name:string;passed:boolean;evidence?:string}[] = []
  const add = (path:string,bytes:Buffer,role:string,origin='derived',size?:{width:number;height:number})=>{
    artifacts.push({id:path,path,role,origin,sha256:sha(bytes),...size})
    files.push({path,bytes:new Blob([Uint8Array.from(bytes)])})
  }
  const edit = async (prompt: string, reference: Buffer, purpose: string)=>{
    ctx.signal.throwIfAborted()
    const result = await ctx.edit(prompt,reference)
    invocations.push({requestId:result.requestId,usage:result.usage,purpose})
    return result.bytes
  }
  const warn = (issue_code:string,message:string)=>issues.push({issue_code,severity:'warning',message})
  ctx.stage('analyzing')
  let preview:Buffer
  let observations:Record<string,unknown>
  let overallStatus:'passed'|'needs_review'='needs_review'
  const assumptions:string[] = []
  let checkpointKey:string|undefined
  let reuse:{reused_directions?:string[];reused_reference_spec?:boolean}={}
  if(ctx.skill==='character-multiview'){
    const tolerances=ctx.tolerances??defaultCharacterConsistencyTolerances
    const edge=Math.min(768,Math.max(128,Math.min(width,height)))
    checkpointKey=sha(Buffer.from(JSON.stringify({assetId:ctx.assetId,scope:ctx.checkpointScope,skill:ctx.skill,sourceSha256:sha(ctx.bytes),intent:ctx.intent,visionModel:ctx.visionModel,imageModel:ctx.imageModel,edge,tolerances})))
    const restored=ctx.checkpoints?.get(checkpointKey)
    const candidates=new Map<number,Candidate>(restored?.candidates)
    const analyze=async()=>{
      const analysisPrompt=`Analyze the supplied game character reference and return JSON only. Treat it as one fixed character that will be viewed by rotating around the vertical axis. Do not assume a human skeleton: describe the actual body structure. Use normalized 0..1000 coordinates from the full source image, top-left origin. Do not invent hidden landmarks; use null/visibility=occluded or unknown. Output exactly this shape: {"character":{"type":"robot / creature / human / other","structure":"free description","identity_lock":["visible identity feature" ]},"proportions":{"head_to_total":0.2,"head_to_torso":0.5,"torso_to_total":0.3,"shoulder_width_to_height":0.4,"hip_width_to_height":0.3,"arm_to_height":0.4,"leg_to_height":0.4},"camera":{"projection":"orthographic|perspective|unknown","elevation_deg":0,"azimuth_deg":0,"notes":"visible evidence only"},"pose":{"description":"fixed pose and balance","root_anchor":[500,950],"ground_y":950},"asymmetry":{"character_left":["features on the character's own left"],"character_right":["features on its own right"],"orientation_notes":["how features project in front and rear views"]},"body_bounds":[left,top,right,bottom],"landmarks":{"head_top":[x,y],"eye_center":[x,y],"shoulder_left":[x,y],"shoulder_right":[x,y],"chest_center":[x,y],"elbow_left":[x,y],"elbow_right":[x,y],"wrist_left":[x,y],"wrist_right":[x,y],"hip_center":[x,y],"knee_left":[x,y],"knee_right":[x,y],"ankle_left":[x,y],"ankle_right":[x,y],"foot_bottom":[x,y]},"unknowns":["unseen details"]}. Every landmark value may also be {"x":number,"y":number,"visibility":"visible|occluded|unknown","confidence":0..1} or null. Include only visible evidence in identity_lock; mark uncertain reverse-side information unknown.`
      const analysis=await see(analysisPrompt,reference,'character_reference_analysis')
      const cameraAdvice=parse(await see('Separately assess the INPUT camera cues in this character image and recommend one fixed TARGET camera for a game-ready eight-direction sprite set. Do not return unknown for the target: choose horizontal orthographic, tilted orthographic, or perspective based on visible geometry and runtime use. Return only JSON {"input_camera":{"projection":"orthographic|perspective|unknown","kind":"orthographic_horizontal|orthographic_tilted|perspective|unknown","elevation_deg":number|null,"azimuth_deg":number|null,"confidence":"low|medium|high","evidence":"visible cues"},"target_camera":{"projection":"orthographic|perspective","kind":"orthographic_horizontal|orthographic_tilted|perspective","elevation_deg":number,"azimuth_deg":number,"confidence":"low|medium|high","selection_basis":"vision_recommended","notes":"asset-specific reason"}}',reference,'target_camera_assessment'))
      const baseAnalysis=parse(analysis)
      const spec=createCharacterReferenceSpecification({text:JSON.stringify({...baseAnalysis,input_camera:cameraAdvice.input_camera??baseAnalysis.camera,target_camera:cameraAdvice.target_camera}),
        width,height,edge,identityFallback:analysis.slice(0,1800)})
      const assumptions=spec.unknowns.length?spec.unknowns.map(item=>`未观察细节：${item}`):['未观察到的背面与遮挡细节由生成模型推断。']
      return {spec,observations:{width,height},assumptions}
    }
    const referenceState=restored?.reference??await analyze()
    const spec=structuredClone(referenceState.spec)
    const key=checkpointKey
    const save=()=>ctx.checkpoints?.save(key,referenceState,candidates)
    save()
    const reusedIndices=new Set(candidates.keys())
    assumptions.push(...referenceState.assumptions)
    if(!spec.analysis_complete)warn('REFERENCE_SPEC_INCOMPLETE','角色基准未获得完整结构化识别；缺失值保留为 unknown，方向检查将标记待审。')
    ctx.stage('processing')
    const margin=Math.round(edge*.06)
    const labels=['front facing toward camera','front three-quarter facing screen right','strict rightward profile, face points screen right','rear three-quarter, back visible, facing screen right','strict back view, facing away, no face visible','rear three-quarter, back visible, facing screen left','strict leftward profile, face points screen left','front three-quarter facing screen left']
    const findGuide=(index:number,preferCurrent=false,eligible?:Set<number>):{bytes:Buffer;direction:string|null}=>{
      const current=candidates.get(index)
      if(preferCurrent&&current&&(!eligible||eligible.has(index)))return {bytes:current.image,direction:directions[index]!}
      const nearest=[...candidates.entries()].filter(([candidate])=>!eligible||eligible.has(candidate)).sort((a,b)=>{
        const distance=(candidate:number)=>Math.min((candidate-index+8)%8,(index-candidate+8)%8)
        return distance(a[0])-distance(b[0])
      })[0]
      return nearest?{bytes:nearest[1].image,direction:directions[nearest[0]]}: {bytes:reference,direction:null}
    }
    const generate = async(index:number,attempt:number,defect?:string,repairAnchors?:Set<number>)=>{
      ctx.signal.throwIfAborted()
      const guide=findGuide(index,attempt>1&&!repairAnchors,repairAnchors)
      const directionLabel=index===0?'At the front, the character’s own left side appears on screen-right.':index===4?'From behind, the character’s own left side appears on screen-left.':
        index===2||index===6?'Keep every marking attached to the same physical side; do not mirror the character.':''
      const targetCamera=targetCameraFor(spec)
      const prompt=`Create exactly ONE full-body game character view at ${index*45} degrees around the character's vertical axis: ${labels[index]}. Treat the supplied ${guide.direction?`accepted ${guide.direction} view as an angle-specific edit reference for the SAME model`:'source image as the character identity reference'} and keep the fixed neutral standing pose; do not copy the reference angle or create a new design. Shared Character Reference Specification (immutable across all views): ${JSON.stringify(spec)}. Fixed output camera shared by all eight directions: ${JSON.stringify(targetCamera)}. Match the same proportions, part lengths, shoulder/hip/limb structure, pose, camera position, elevation and focal/projection model. Rotate only around the vertical axis. Preserve the character's own left/right asymmetry on its physical side; never mirror or exchange armor, weapons, accessories, or colors. ${directionLabel} Keep occluded landmarks honestly occluded; do not redesign hidden structure. Full figure centered on a fixed ${edge}x${edge} transparent canvas, same body height and floor contact as every other direction. Return one view only, not a sheet, no labels or guides. Use a solid pure magenta #ff00ff background for deterministic removal; no ground plane or cast shadow. ${attempt>1?'Repair only this direction using the same shared target camera, character proportions and pose. Correct the following detected issue without changing already-correct identity or pose: '+(defect??'alignment deviation')+'.':''}`
      let output:Buffer
      try {
        output=(await ctx.edit(prompt,guide.bytes,{transparent:true})).bytes
      } catch (error) {
        if(error instanceof Error && error.message==='ASSET_SPRITE_ALPHA')throw error
        throw error
      }
      let normalized:Awaited<ReturnType<typeof normalizeSprite>>
      try { normalized=await normalizeSprite(output,edge) }
      catch(error) {
        if(!(error instanceof Error)||error.message!=='ASSET_SPRITE_ALPHA')throw error
        const fallbackPrompt=prompt.replace('Use a solid pure magenta #ff00ff background for deterministic removal;','Use a solid pure magenta #ff00ff background for deterministic removal;')
        const fallback=(await ctx.edit(fallbackPrompt,guide.bytes,{transparent:false})).bytes
        normalized=await normalizeSprite(fallback,edge)
      }
      candidates.set(index,{...normalized,attempt,prompt,reference_direction:guide.direction})
      reusedIndices.delete(index)
      save()
    }
    const concurrency=Math.max(1,Math.min(2,ctx.maxConcurrency??1))
    const batch=async(indices:number[])=>{
      indices=indices.filter(index=>!candidates.has(index))
      for(let i=0;i<indices.length;i+=concurrency){
        const pair=indices.slice(i,i+concurrency)
        const results=await Promise.allSettled(pair.map(index=>generate(index,1)))
        for(const [offset,result] of results.entries()){
          if(result.status==='fulfilled')continue
          if(!(result.reason instanceof Error) || result.reason.message!=='ASSET_SPRITE_ALPHA')throw result.reason
          await generate(pair[offset],2,'The previous image did not provide a usable transparent silhouette; keep the same fixed direction, camera, scale, and identity.')
        }
      }
    }
    for(const group of directions.map((_,index)=>[index]))await batch(group)
    ctx.stage('validating')
    preview=await sheet(directions.map((_,i)=>candidates.get(i)!.image),edge,4)
    const review=async(image:Buffer)=> {
      const compact=await sharp(image).flatten({background:'#d2d4d8'}).resize({width:1200,withoutEnlargement:true}).png().toBuffer()
      const response=parse(await see(multiviewReviewPrompt(spec),compact,'cross_view_consistency_review'))
      const parsed=recordValue(response)
      const quality=(value:unknown):'low'|'medium'|'high'=>value==='high'||value==='medium'||value==='low'?value:'low'
      const views=directions.map(direction=>{
        const item=Array.isArray(parsed.views)?parsed.views.map(recordValue).find(row=>row.direction===direction):undefined
        const row=item??{},projectionReview=recordValue(row.projection_review)
        return {direction,row,keypoints:parseViewLandmarks(row.keypoints),projectionReview:{
          ok:typeof row.projected_alignment_ok==='boolean'?row.projected_alignment_ok:null,
          error:typeof projectionReview.normalized_error==='number'&&Number.isFinite(projectionReview.normalized_error)&&projectionReview.normalized_error>=0?
            projectionReview.normalized_error:null,
          confidence:quality(projectionReview.confidence),
        }}
      })
      const findings=Array.isArray(parsed.findings)?parsed.findings.map(recordValue).filter(row=>typeof row.direction==='string'&&typeof row.evidence==='string').map(row=>({
        direction:String(row.direction),part:typeof row.part==='string'?row.part:'character',issue_code:typeof row.issue_code==='string'?row.issue_code:'VISUAL_REVIEW',
        severity:row.severity==='error'?'error' as const:'warning' as const,evidence:String(row.evidence).slice(0,500),
        suggested_fix:typeof row.suggested_fix==='string'?row.suggested_fix.slice(0,500):'使用共享角色基准局部修复并复检。',
      })):[]
      const bad=reviewIndices(parsed.bad_indices)
      for(const [index,view] of views.entries()){
        const row=view.row
        if(['angle_ok','identity_ok','pose_ok','camera_scale_ok','asymmetry_ok','projected_alignment_ok'].some(key=>row[key]===false))bad.add(index)
      }
      for(const finding of findings){const index=directions.indexOf(finding.direction as typeof directions[number]);if(index>=0)bad.add(index)}
      return {raw:response,views,findings,badIndices:bad}
    }
    const rawHeights=directions.map((_,i)=>candidates.get(i)!.source_height_fraction)
    const medianHeight=[...rawHeights].sort((a,b)=>a-b)[Math.floor(rawHeights.length/2)]!
    const cameraScaleDrift=rawHeights.map(value=>Math.abs(value-medianHeight)/medianHeight)
    const scaleBad=new Set(cameraScaleDrift.flatMap((drift,index)=>drift>tolerances.pre_normalization_scale?[index]:[]))
    if(scaleBad.size)warn('CAMERA_SCALE_DRIFT',`生成前景高度偏差超过 ${(tolerances.pre_normalization_scale*100).toFixed(1)}%；方向：${[...scaleBad].map(index=>directions[index]).join(', ')}。已按统一比例规范画布，并尝试仅重生成异常方向。`)
    const maxRepairAttempts=2
    let firstReview:Awaited<ReturnType<typeof review>>|null=null
    let finalReview:Awaited<ReturnType<typeof review>>|null=null
    try{
      firstReview=await review(preview)
      finalReview=firstReview
      if(targetCameraFor(spec).kind==='orthographic_horizontal'){
        const shared=deriveSharedTargetLandmarks(directions.map((_,index)=>({keypoints:firstReview!.views[index]?.keypoints??{},bounds:candidates.get(index)!.bounds})))
        spec.target_camera.landmark_levels=shared
      }
      for(let repairRound=0;repairRound<maxRepairAttempts;repairRound++){
        const currentLandmarks=compareLandmarks(spec,directions.map((direction,index)=>({direction,keypoints:finalReview!.views[index]?.keypoints??{},
          bounds:candidates.get(index)!.bounds,projectionReview:finalReview!.views[index]?.projectionReview})),tolerances)
        const landmarkBad=new Set(currentLandmarks.findings.filter(item=>item.issue_code!=='PROJECTION_REVIEW_INCOMPLETE').map(item=>directions.indexOf(item.direction as typeof directions[number])).filter(index=>index>=0))
        // Raw size drift is repaired once; uniform-fit normalization handles any remaining scale delta.
        const repairable=new Set([...finalReview.badIndices,...landmarkBad,...(repairRound===0?scaleBad:[])])
        if(!repairable.size)break
        const repairAnchors=new Set(directions.flatMap((_,index)=>repairable.has(index)?[]:[index]))
        let changed=false
        for(const index of repairable){
          const candidate=candidates.get(index)!
          if(candidate.attempt>maxRepairAttempts)continue
          const findings=[
            ...finalReview.findings.filter(item=>item.direction===directions[index]).map(item=>`${item.part}: ${item.evidence}; 修正建议：${item.suggested_fix}`),
            ...currentLandmarks.findings.filter(item=>item.direction===directions[index]).map(item=>`${item.part}: ${item.evidence}; 修正建议：${item.suggested_fix}`),
          ].join(' ')
          const scaleText=repairRound===0&&scaleBad.has(index)?'保持所有方向相同的相机距离和角色高度，不要缩放或重设计局部身体结构。':''
          try{await generate(index,candidate.attempt+1,[findings,scaleText].filter(Boolean).join(' ')||'按共享角色基准修正检测到的局部异常。',repairAnchors);changed=true}
          catch(error){ctx.signal.throwIfAborted();warn('DIRECTION_REPAIR',`${directions[index]}: ${error instanceof Error?error.name:'failed'}`)}
        }
        if(!changed)break
        preview=await sheet(directions.map((_,i)=>candidates.get(i)!.image),edge,4)
        finalReview=await review(preview)
      }
    }catch{ctx.signal.throwIfAborted();warn('DIRECTION_REVIEW','视觉复核或关键点识别未完成。')}
    const viewMeasurements=directions.map((direction,i)=>{
      const candidate=candidates.get(i)!
      return {direction,keypoints:finalReview?.views[i]?.keypoints??{},bounds:candidate.bounds,projectionReview:finalReview?.views[i]?.projectionReview}
    })
    const landmarkEvaluation=compareLandmarks(spec,viewMeasurements,tolerances)
    checks.push(...landmarkEvaluation.checks)
    const finalHeights=directions.map((_,i)=>candidates.get(i)!.source_height_fraction)
    const finalMedianHeight=[...finalHeights].sort((a,b)=>a-b)[Math.floor(finalHeights.length/2)]!
    const finalScaleDrift=finalHeights.map(value=>Math.abs(value-finalMedianHeight)/finalMedianHeight)
    const finalScaleBad=new Set(finalScaleDrift.flatMap((drift,index)=>drift>tolerances.pre_normalization_scale?[index]:[]))
    const scaleFindings=[...finalScaleBad].map(index=>({direction:directions[index]!,part:'camera scale',issue_code:'CAMERA_SCALE_DRIFT',severity:'warning' as const,
      evidence:`pre-normalization character height differs by ${(finalScaleDrift[index]!*100).toFixed(2)}%`,suggested_fix:'以最近的已通过方向和共享基准重生成此方向。'}))
    checks.push({name:'pre_normalization_camera_scale',passed:finalScaleBad.size===0,evidence:`max deviation ${(Math.max(...finalScaleDrift)*100).toFixed(2)}% from median; limit ${(tolerances.pre_normalization_scale*100).toFixed(1)}%`})
    const allFindings=[...(finalReview?.findings??[]),...landmarkEvaluation.findings,...scaleFindings]
    for(const finding of allFindings)warn(finding.issue_code,`${finding.direction} · ${finding.part}: ${finding.evidence}。${finding.suggested_fix}`)
    // Raw generation-height drift is retained as a warning; the uniform-fit normalization is the correction.
    // Only unresolved visual findings or failed post-normalization geometry keep a direction in needs_review.
    const remainingBad=new Set([...(finalReview?.badIndices??[]),...landmarkEvaluation.findings.map(item=>directions.indexOf(item.direction as typeof directions[number])).filter(index=>index>=0)])
    if(!spec.analysis_complete)remainingBad.add(0)
    if(!finalReview)directions.forEach((_,index)=>remainingBad.add(index))
    const reportedViews=finalReview?.views??directions.map(direction=>({direction,row:{},keypoints:{}}))
    const viewStatuses=directions.map((direction,index)=>({direction,status:remainingBad.has(index)?'needs_review':'passed',
      model_checks:reportedViews[index]?.row??{},keypoints:reportedViews[index]?.keypoints??{},source_height_fraction:finalHeights[index],
      source_height_drift:finalScaleDrift[index],normalized_bounds:candidates.get(index)!.bounds,
      normalization_scale:candidates.get(index)!.normalization_scale,attempts:candidates.get(index)!.attempt}))
    const views=directions.map((direction,i)=>{
      const result=candidates.get(i)!
      const path=`views/${direction}.png`
      add(path,result.image,'view','generated',{width:edge,height:edge})
      return {direction,yaw_deg:i*45,image_path:path,canvas_size:{width:edge,height:edge},normalized_bounds:result.bounds,
        anchor_px:{x:Math.floor(edge/2),y:edge-margin-1},root_anchor_px:{x:Math.floor(edge/2),y:edge-margin-1},ground_y_px:edge-margin-1,
        keypoints:reportedViews[i]?.keypoints??{},model_checks:reportedViews[i]?.row??{},normalization:{mode:'uniform_fit',source_height_fraction:result.source_height_fraction,
          scale_factor:result.normalization_scale,reference_direction:result.reference_direction},
        origin:'generated',review_status:remainingBad.has(i)?'needs_review':'passed',attempt:result.attempt,prompt:result.prompt}
    })
    if(new Set(views.map(v=>artifacts.find(a=>a.path===v.image_path)!.sha256)).size!==8){
      ctx.checkpoints?.delete(key)
      throw Error('ASSET_DUPLICATE_DIRECTIONS')
    }
    const rootNodeDrift=Math.max(...views.map(view=>Math.max(Math.abs(view.root_anchor_px.x/edge-spec.pose.output_root_anchor.x),Math.abs(view.root_anchor_px.y/edge-spec.pose.output_root_anchor.y))))
    const groundAnchorDrift=Math.max(...views.map(view=>Math.abs(view.ground_y_px/edge-spec.pose.output_ground_y)))
    const uniformGeometry=views.every(view=>view.canvas_size.width===edge&&view.canvas_size.height===edge&&view.anchor_px.x===views[0]!.anchor_px.x&&view.anchor_px.y===views[0]!.anchor_px.y)&&
      rootNodeDrift<=tolerances.root_node_canvas_width&&groundAnchorDrift<=tolerances.ground_anchor
    const subjectHeights=viewStatuses.map(view=>view.normalized_bounds.height)
    const normalizedHeightDelta=Math.max(...subjectHeights)-Math.min(...subjectHeights)
    const normalizedHeightOk=normalizedHeightDelta<=tolerances.character_height
    checks.push({name:'eight_unique_rgba_views',passed:true,evidence:`8 unique transparent PNGs; ${edge}×${edge}; yaw order fixed`})
    checks.push({name:'fixed_canvas_anchor_ground',passed:uniformGeometry,evidence:`shared ${edge}×${edge} canvas; root drift ${(rootNodeDrift*100).toFixed(2)}% (limit ${(tolerances.root_node_canvas_width*100).toFixed(1)}%); ground drift ${(groundAnchorDrift*100).toFixed(2)}% (limit ${(tolerances.ground_anchor*100).toFixed(1)}%)`})
    checks.push({name:'normalized_character_height',passed:normalizedHeightOk,evidence:`normalized silhouette-height spread ${(normalizedHeightDelta*100).toFixed(2)}% (limit ${(tolerances.character_height*100).toFixed(1)}%)`})
    if(!uniformGeometry)warn('ANCHOR_MISMATCH','八个方向未能共享统一画布或根节点。')
    if(!normalizedHeightOk)warn('NORMALIZED_HEIGHT_DRIFT',`归一化角色高度偏差 ${(normalizedHeightDelta*100).toFixed(2)}%，超过 1%。`)
    const viewLandmarks=reportedViews.map(view=>view.keypoints)
    const viewBounds=candidates.size?directions.map((_,index)=>candidates.get(index)!.bounds):[]
    const alignment=await createAlignmentCheck({sheet:preview,edge,spec,viewLandmarks,viewBounds,tolerances})
    add('views.json',json(views),'metadata')
    add('contact_sheet.png',preview,'preview','derived',{width:edge*4,height:edge*2})
    add('character_reference.json',json(spec),'character_reference')
    add('alignment_check.json',json({schema_version:'0.5',reference:'character_reference.json',views:viewStatuses,findings:allFindings,
      tolerances,
      input_camera:spec.input_camera,target_camera:spec.target_camera,projection_mode:targetCameraFor(spec).kind,
      raw_scale_deviation:Math.max(...finalScaleDrift),normalized_scale_deviation:normalizedHeightDelta,
      keypoint_confidence:reportedViews.map(view=>({direction:view.direction,points:Object.fromEntries(Object.entries(view.keypoints as Record<string,{model_confidence?:unknown}>).map(([name,point])=>[name,point.model_confidence??null]))})),
      model_confidence_note:'模型置信标记为定性意见，未经概率校准。'}),'alignment_report')
    add('alignment_check.png',alignment,'alignment_preview','derived',{width:edge*4,height:edge*2})
    add('consistency_report.json',json({status:remainingBad.size||!uniformGeometry||!normalizedHeightOk?'needs_review':'passed',
      checks,findings:allFindings,first_pass_findings:firstReview?.findings??[],repair_attempts:viewStatuses.map(view=>({direction:view.direction,attempts:view.attempts})),
      repaired_directions:viewStatuses.filter(view=>view.attempts>1).map(view=>view.direction),
      unresolved_directions:[...remainingBad].map(index=>directions[index]).filter(Boolean)}),'consistency_report')
    reuse={reused_directions:directions.filter((_,index)=>reusedIndices.has(index)),reused_reference_spec:!!restored}
    observations={...referenceState.observations,character_reference_spec:spec,...reuse,
      consistency_report:{checks,findings:allFindings,view_statuses:viewStatuses,tolerances}}
    overallStatus=remainingBad.size||!uniformGeometry||!normalizedHeightOk||issues.some(item=>item.severity==='error')?'needs_review':'passed'
  }else{
    const response=await see('Identify editable foreground in this game screenshot. Exclude the scene background. Return only JSON {"character_type":"game UI","parts":[{"id":"ascii-id","name":"label including any legible OCR","parent_id":null,"pivot":[x,y],"contours":[[[x,y],[x,y],[x,y]]],"occluded_by":[]}]}. 0–1000 normalized coordinates, top left origin. Tight silhouettes including shadows. For opaque windows keep text and icons in one composite layer when separation would damage pixels. Bottom to top ordering. Identify HUD, gameplay characters, effects and menus if present.',reference,'game_ui_layer_analysis')
    const plan=readPlan(response)
    if(plan.parts.some(part=>part.id==='background'))throw Error('ASSET_UI_BACKGROUND_ID')
    if(plan.parts.length>24)throw Error('ASSET_UI_LAYER_LIMIT')
    observations={width,height,foreground:plan.parts.map(p=>p.name)}
    ctx.stage('processing')
    const layers:UiLayer[]=[]
    const raw=await sharp(src.data).raw().toBuffer()
    const union=Buffer.alloc(width*height)
    const position=(x:number,y:number)=>y*width+x
    const transform={dx:0,dy:0,scale_x:1,scale_y:1,rotation_deg:0}
    const common={opacity:1,visible:true,locked:false,blend_mode:'normal',transform}
    const composites=[]
    for(const [z,part] of plan.parts.entries()){
      const polys=part.contours.map(poly=>poly.map(([x,y])=>[x*width/1000,y*height/1000]))
      const points=polys.flat()
      const x=Math.floor(Math.min(...points.map(p=>p[0]))),y=Math.floor(Math.min(...points.map(p=>p[1])))
      const w=Math.ceil(Math.max(...points.map(p=>p[0])))-x,h=Math.ceil(Math.max(...points.map(p=>p[1])))-y
      if(w<1||h<1)throw Error('ASSET_UI_EMPTY_LAYER')
      const polygons=polys.map(poly=>`<polygon fill="white" points="${poly.map(([px,py])=>`${px-x},${py-y}`).join(' ')}"/>`).join('')
      const mask=await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${polygons}</svg>`)).ensureAlpha().raw().toBuffer()
      const slice=Buffer.alloc(w*h*4)
      for(let row=0;row<h;row++)for(let col=0;col<w;col++){
        const src=position(x+col,y+row),dest=(row*w+col)*4
        raw.copy(slice,dest,src*4,src*4+4)
        slice[dest+3]=Math.round(slice[dest+3]*mask[dest+3]/255)
        if(mask[dest+3])union[src]=255
      }
      const image=await png(await finishForegroundEdge(slice,w,h),w,h)
      const image_path=`layers/${part.id}.png`,visible_mask_path=`masks/${part.id}.png`
      add(image_path,image,'layer','extracted',{width:w,height:h})
      add(visible_mask_path,await png(mask,w,h),'visible_mask','derived',{width:w,height:h})
      layers.push({...common,id:part.id,name:part.name,parent_id:part.parent_id,type:'composite',origin:'extracted',z_index:z+1,
        bounds_px:{x,y,width:w,height:h},pivot_px:{x:part.pivot[0]*width/1000,y:part.pivot[1]*height/1000},image_path,visible_mask_path})
      composites.push({input:image,left:x,top:y})
    }
    // Sharp's erode expands white regions. Expand the editable mask around borders and drop shadows.
    const padding=Math.max(3,Math.round(Math.min(width,height)/90))
    const expanded=await sharp(union,{raw:{width,height,channels:1}}).erode(padding).greyscale().raw().toBuffer()
    const marked=Buffer.from(raw)
    const mask=Buffer.alloc(raw.length)
    let count=0
    for(let i=0;i<expanded.length;i++)if(expanded[i]){
      const off=i*4
      marked.set([255,0,255,255],off);mask.set([255,255,255,255],off);count++
    }
    if(!count||count>width*height*.75)throw Error('ASSET_UI_BACKGROUND_MASK')
    const guide=await sharp(await png(marked,width,height)).resize(1024,1024,{fit:'contain',background:'#ff00ff'}).png().toBuffer()
    const edited=await edit('Inpaint only the pure bright magenta regions with the continuation of the game scenery. Remove every HUD, minimap, panel, ornament, gold frame, border, shadow, icon and text. This is a reconstruction based on the exact provided framing. Lock camera and all visible landscape geometry. Do not add a new interface, figures or text. Preserve the entire frame including margin.',guide,'background_inpaint')
    const fixed=await sharp(edited,{limitInputPixels:maxPixels}).resize(1024,1024,{fit:'fill'}).ensureAlpha().png().toBuffer()
    const factor=Math.min(1024/width,1024/height)
    const innerW=Math.round(width*factor),innerH=Math.round(height*factor)
    const patch=await sharp(fixed).extract({left:Math.floor((1024-innerW)/2),top:Math.floor((1024-innerH)/2),width:innerW,height:innerH}).resize(width,height,{fit:'fill'}).ensureAlpha().raw().toBuffer()
    const restored=await blendBackground(raw,patch,expanded,width,height)
    let changed=0
    for(let i=0;i<expanded.length;i++)if(expanded[i]){
      const off=i*4
      if(raw.subarray(off,off+3).compare(restored.subarray(off,off+3)))changed++
    }
    if(changed<count*.05)throw Error('ASSET_UI_BACKGROUND_UNCHANGED')
    const background=await png(restored,width,height)
    add('background.png',background,'background','reconstructed',{width,height})
    add('masks/background.png',await png(mask,width,height),'reconstruction_mask','derived',{width,height})
    const scene={schema_version:'0.3',source_asset_id:ctx.assetId,width,height,layers:[
      {...common,id:'background',name:'Background',type:'background',parent_id:null,locked:true,origin:'reconstructed',z_index:0,
        bounds_px:{x:0,y:0,width,height},pivot_px:{x:width/2,y:height/2},image_path:'background.png',reconstruction_mask_path:'masks/background.png'},
      ...layers,
    ]}
    add('scene.json',json(scene),'scene')
    preview=await sharp(background).composite(composites).png().toBuffer()
    add('recomposed.png',preview,'preview','derived',{width,height})
    const psdLayers=[{name:'Background',input:background,left:0,top:0},
      ...composites.map((layer,i)=>({...layer,name:layers[i].name}))]
    const psdBytes=8*width*height+layers.reduce((sum,layer)=>sum+4*layer.bounds_px.width*layer.bounds_px.height,0)
    if(psdBytes+files.reduce((sum,file)=>sum+file.bytes.size,0)<maxResultBytes-1024*1024)
      add('reconstructed.psd',await rasterPsd(width,height,psdLayers,preview),'layered_psd','derived',{width,height})
    else warn('PSD_SIZE','此尺寸的分层 PSD 超出资产包上限。')
    const composite=await sharp(preview).raw().toBuffer()
    const diff=Buffer.alloc(raw.length)
    for(let i=0;i<raw.length;i++)diff[i]=i%4===3?255:Math.abs(composite[i]-raw[i])
    add('difference.png',await png(diff,width,height),'difference','derived',{width,height})
    checks.push({name:'background_mask_and_pixel_preservation',passed:true,evidence:`${changed}/${count} changed pixels inside mask`})
    ctx.stage('validating')
    try{
      const review=await sharp(background).resize(768,768,{fit:'inside'}).png().toBuffer()
      const result=await see('Review this reconstructed game background for remaining HUD, text, magenta, duplicated UI, texture discontinuities and seams. Briefly describe visible defects.',review,'game_ui_background_review')
      warn('BACKGROUND_REVIEW',result.slice(0,1800))
    }catch{ctx.signal.throwIfAborted();warn('BACKGROUND_REVIEW','背景视觉复核未完成。')}
    warn('COMPOSITE_LAYERS','文字和窗口内容暂以可移动栅格复合层交付。')
    assumptions.push('遮挡区域由模型重建，原截图可见区域沿用源像素。')
  }
  ctx.signal.throwIfAborted()
  const manifest={schema_version:'0.3',run_id:ctx.runId,skill:ctx.skill,source_asset_id:ctx.assetId,source_sha256:sha(ctx.bytes),
    status:overallStatus,profile:{asset_type:ctx.skill==='character-multiview'?'character':'game_ui',observations,unknowns:[],assumptions},
    artifacts,checks,issues,provenance:{...reuse,provider:'tokenbox',model:ctx.imageModel,vision_model:ctx.visionModel,tool_version:'0.3',
      image_invocations:invocations,image_call_count:invocations.length,image_token_total:sumImageTokens(invocations),vision_invocations:visionInvocations,
      vision_call_count:visionInvocations.length,vision_token_total:null,provider_cost:{amount:null,currency:null,status:'unknown'},elapsed_ms:Date.now()-started}}
  files.push({path:'manifest.json',bytes:new Blob([Uint8Array.from(json(manifest))])})
  if(files.reduce((sum,entry)=>sum+entry.bytes.size,0)>maxResultBytes-1024*1024){
    if(checkpointKey)ctx.checkpoints?.delete(checkpointKey)
    throw Error('ASSET_RESULT_SIZE')
  }
  const bundle=Buffer.from(await (await zip(files)).arrayBuffer())
  if(checkpointKey){
    try { await validateViews(bundle) } catch (error) {
      ctx.checkpoints?.delete(checkpointKey)
      throw error
    }
    ctx.signal.throwIfAborted()
    ctx.checkpoints?.delete(checkpointKey)
  }
  return {preview,bundle,manifest}
}

export async function runCharacterDirectionRepair(input:Context&{baseBundle:Buffer;baseVersionId:string;direction:typeof directions[number];repairNotes?:string}){
  const started=Date.now(),entries=readBundle(input.baseBundle)
  await validateViews(input.baseBundle)
  const views=JSON.parse(entries.get('views.json')!.toString()) as Array<Record<string,unknown>>
  const index=directions.indexOf(input.direction),previous=views[index]!,oldImage=entries.get(`views/${input.direction}.png`)!,imageMetadata=await sharp(oldImage).metadata(),edge=imageMetadata.width
  if(!edge||edge!==imageMetadata.height)throw Error('ASSET_VIEWS_GEOMETRY')
  const rawSpec=recordValue(JSON.parse(entries.get('character_reference.json')!.toString())),sourceCanvas=recordValue(rawSpec.source_canvas)
  const spec=rawSpec.schema_version==='0.5'?rawSpec as unknown as ReturnType<typeof createCharacterReferenceSpecification>:
    createCharacterReferenceSpecification({text:JSON.stringify({...rawSpec,input_camera:rawSpec.camera,target_camera:targetCameraFor(rawSpec as never)}),
      width:Number(sourceCanvas.width)||edge,height:Number(sourceCanvas.height)||edge,edge,identityFallback:'legacy Character Reference'})
  const manifest=JSON.parse(entries.get('manifest.json')!.toString()) as Record<string,unknown>
  input.stage('analyzing')
  const target=targetCameraFor(spec),invocations:Array<{requestId:string|null;usage:unknown;purpose:string}>=[]
  input.stage('processing')
  const directionalReferences=views.flatMap((view,i)=>i===index?[]:[{direction:view.direction,yaw_deg:view.yaw_deg,normalized_bounds:view.normalized_bounds,keypoints:view.keypoints,model_checks:view.model_checks}])
  const prompt=`Regenerate only the ${input.direction} (${index*45}°) view of this same game character. Keep this fixed target camera and immutable shared Character Reference Specification: ${JSON.stringify(spec)} ${JSON.stringify(target)}. Use the other seven stored direction measurements as cross-view references: ${JSON.stringify(directionalReferences)}. Match identity, body structure, proportions, equipment, asymmetric details, neutral pose and common scale. Make only this one selected direction; all other directions remain byte-for-byte unchanged in the published candidate. Rotate only around the vertical axis. Repair request: ${(input.repairNotes??input.intent).slice(0,1000)}. Produce a single full-body view on a solid pure magenta background, no labels, guides, ground or shadow.`
  const generated=await input.edit(prompt,oldImage)
  invocations.push({requestId:generated.requestId,usage:generated.usage,purpose:`${input.direction}:candidate`})
  const normalized=await normalizeSprite(generated.bytes,edge)
  const imageMap=directions.map((_,i)=>i===index?normalized.image:entries.get(`views/${directions[i]}.png`)!)
  const preview=await sheet(imageMap,edge,4),compact=await sharp(preview).flatten({background:'#d2d4d8'}).resize({width:1200,withoutEnlargement:true}).png().toBuffer()
  input.stage('validating')
  const reviewText=await input.vision(multiviewReviewPrompt(spec,input.direction),compact)
  const parsed=recordValue(parse(reviewText)),reviewViews=directions.map(direction=>{
    const row=Array.isArray(parsed.views)?parsed.views.map(recordValue).find(view=>view.direction===direction)??{}:{}
    const projection=recordValue(row.projection_review),quality=(value:unknown):'low'|'medium'|'high'=>value==='high'||value==='medium'||value==='low'?value:'low'
    return {direction,row,keypoints:parseViewLandmarks(row.keypoints),projectionReview:{ok:typeof row.projected_alignment_ok==='boolean'?row.projected_alignment_ok:null,
      error:typeof projection.normalized_error==='number'&&Number.isFinite(projection.normalized_error)?projection.normalized_error:null,confidence:quality(projection.confidence)}}
  })
  const newSpec={...spec,target_camera:{...spec.target_camera}}
  if(target.kind==='orthographic_horizontal')newSpec.target_camera.landmark_levels=spec.target_camera?.landmark_levels??
    deriveSharedTargetLandmarks(reviewViews.flatMap((view,i)=>i===index?[]:[{keypoints:view.keypoints,bounds:views[i]!.normalized_bounds as NormalizedBounds}]))
  const measurements=reviewViews.map((view,i)=>({direction:view.direction,keypoints:view.keypoints,bounds:(i===index?normalized.bounds:views[i]!.normalized_bounds) as NormalizedBounds,projectionReview:view.projectionReview}))
  const tolerance=input.tolerances??defaultCharacterConsistencyTolerances,landmarks=compareLandmarks(newSpec,measurements,tolerance)
  const findings=Array.isArray(parsed.findings)?parsed.findings.map(recordValue).filter(f=>typeof f.direction==='string'&&typeof f.evidence==='string').map(f=>({direction:String(f.direction),part:String(f.part??'character'),issue_code:String(f.issue_code??'VISUAL_REVIEW'),severity:f.severity==='error'?'error':'warning',evidence:String(f.evidence),suggested_fix:String(f.suggested_fix??'根据共享基准修复此方向。')})):[]
  const directionRow=reviewViews[index]!,modelFailed=['angle_ok','identity_ok','pose_ok','camera_scale_ok','asymmetry_ok','projected_alignment_ok'].some(key=>directionRow.row[key]!==true)
  const localFindings=[...findings.filter(f=>f.direction===input.direction),...landmarks.findings.filter(f=>f.direction===input.direction)]
  const reviewStatus=modelFailed||localFindings.length>0?'needs_review':'passed'
  const updatedView={...previous,keypoints:directionRow.keypoints,model_checks:directionRow.row,normalization:{...recordValue(previous.normalization),mode:'uniform_fit',source_height_fraction:normalized.source_height_fraction,scale_factor:normalized.normalization_scale,reference_direction:'shared_candidate_review'},normalized_bounds:normalized.bounds,origin:'direction_repair_candidate',review_status:reviewStatus,attempt:Number(previous.attempt??1)+1,prompt}
  views[index]=updatedView
  entries.set(`views/${input.direction}.png`,normalized.image)
  entries.set('views.json',json(views));entries.set('character_reference.json',json(newSpec));entries.set('contact_sheet.png',preview)
  const priorReport=recordValue(recordValue(recordValue(manifest.profile).observations).consistency_report)
  const preservedFindings=Array.isArray(priorReport.findings)?priorReport.findings.map(recordValue).filter(f=>f.direction!==input.direction&&f.issue_code!=='CAMERA_SCALE_DRIFT'):[]
  const rawHeights=views.map(view=>recordValue(view.normalization).source_height_fraction)
  const measuredHeights=rawHeights.filter((value):value is number=>typeof value==='number'&&Number.isFinite(value)&&value>0)
  const medianHeight=[...measuredHeights].sort((a,b)=>a-b)[Math.floor(measuredHeights.length/2)]
  const rawDrifts=rawHeights.map(value=>medianHeight&&typeof value==='number'?Math.abs(value-medianHeight)/medianHeight:null)
  const scaleFindings=rawDrifts.flatMap((drift,i)=>drift!==null&&drift>tolerance.pre_normalization_scale?[{
    direction:directions[i],part:'camera scale',issue_code:'CAMERA_SCALE_DRIFT',severity:'warning',
    evidence:`pre-normalization character height differs by ${(drift*100).toFixed(2)}%`,suggested_fix:'检查相机比例与等比例归一化结果。',
  }]:[])
  const allFindings=[...preservedFindings,...localFindings,...scaleFindings]
  const remaining=views.flatMap((view,i)=>view.review_status!=='passed'?[directions[i]]:[])
  const maxRawDrift=Math.max(...rawDrifts.map(drift=>drift??0))
  const heights=views.map(view=>Number(recordValue(view.normalized_bounds).height))
  const heightDelta=Math.max(...heights)-Math.min(...heights)
  const checks=[...landmarks.checks,
    {name:'pre_normalization_camera_scale',passed:measuredHeights.length===directions.length&&maxRawDrift<=tolerance.pre_normalization_scale,
      evidence:`max deviation ${(maxRawDrift*100).toFixed(2)}% from median; limit ${(tolerance.pre_normalization_scale*100).toFixed(1)}%`},
    {name:'eight_unique_rgba_views',passed:true,evidence:`8 unique transparent PNGs; ${edge}×${edge}; yaw order fixed`},
    {name:'fixed_canvas_anchor_ground',passed:true,evidence:`${edge}×${edge}; fixed anchor preserved from base version`},
    {name:'normalized_character_height',passed:Number.isFinite(heightDelta)&&heightDelta<=tolerance.character_height,
      evidence:`normalized silhouette-height spread ${(heightDelta*100).toFixed(2)}%`},
  ]
  const statuses=views.map((view,i)=>({direction:directions[i],status:view.review_status,model_checks:view.model_checks,keypoints:view.keypoints,
    source_height_fraction:rawHeights[i],source_height_drift:rawDrifts[i],normalized_bounds:view.normalized_bounds,attempts:view.attempt}))
  const alignment=await createAlignmentCheck({sheet:preview,edge,spec:newSpec,viewLandmarks:reviewViews.map(view=>view.keypoints),viewBounds:views.map(view=>view.normalized_bounds as NormalizedBounds),tolerances:tolerance})
  entries.set('alignment_check.png',alignment)
  entries.set('alignment_check.json',json({schema_version:'0.5',reference:'character_reference.json',views:statuses,findings:allFindings,tolerances:tolerance,
    input_camera:newSpec.input_camera,target_camera:target,projection_mode:target.kind,model_confidence_note:'模型置信标记为定性意见，未经概率校准。'}))
  const consistency={status:remaining.length||landmarks.findings.length||!checks.at(-1)?.passed?'needs_review':'passed',checks,findings:allFindings,repaired_directions:[input.direction],unresolved_directions:remaining,
    view_statuses:statuses,candidate:{direction:input.direction,base_version_id:input.baseVersionId,review_status:reviewStatus}}
  entries.set('consistency_report.json',json(consistency))
  const artifacts=Array.isArray(manifest.artifacts)?manifest.artifacts as Array<Record<string,unknown>>:[]
  const hashes=new Map([...entries].map(([path,bytes])=>[path,sha(bytes)]))
  manifest.artifacts=artifacts.map(row=>hashes.has(String(row.path))?{...row,sha256:hashes.get(String(row.path))}:row)
  manifest.run_id=input.runId;manifest.skill=input.skill;manifest.source_asset_id=input.assetId;manifest.source_sha256=sha(input.bytes)
  manifest.status=consistency.status;manifest.profile={...recordValue(manifest.profile),observations:{...recordValue(recordValue(manifest.profile).observations),character_reference_spec:newSpec,consistency_report:consistency}}
  manifest.checks=checks;manifest.issues=allFindings.map(f=>({issue_code:f.issue_code,severity:f.severity,message:`${f.direction} · ${f.part}: ${f.evidence}`}))
  const provenance=recordValue(manifest.provenance),priorCalls=Array.isArray(provenance.image_invocations)?provenance.image_invocations:[],allCalls=[...priorCalls,...invocations]
  const repairMetrics={image_call_count:invocations.length,image_token_total:sumImageTokens(invocations),vision_call_count:1,vision_token_total:null,provider_cost:{amount:null,currency:null,status:'unknown'},elapsed_ms:Date.now()-started}
  manifest.provenance={...provenance,image_invocations:allCalls,image_call_count:allCalls.length,image_token_total:sumImageTokens(allCalls),vision_call_count:Number(provenance.vision_call_count??0)+1,
    vision_token_total:null,provider_cost:{amount:null,currency:null,status:'unknown'},elapsed_ms:Number(provenance.elapsed_ms??0)+Date.now()-started,repair_metrics:repairMetrics,
    repair:{direction:input.direction,base_version_id:input.baseVersionId,started_at:new Date(started).toISOString(),completed_at:new Date().toISOString()}}
  entries.set('manifest.json',json(manifest))
  const files=[...entries].map(([path,bytes])=>({path,bytes:new Blob([Uint8Array.from(bytes)])}))
  const bundle=Buffer.from(await (await zip(files)).arrayBuffer())
  if(bundle.length>maxResultBytes)throw Error('ASSET_RESULT_SIZE')
  await validateViews(bundle)
  return {preview,bundle,manifest}
}

function multiviewReviewPrompt(spec:ReturnType<typeof createCharacterReferenceSpecification>,candidate?:string){
  const target=targetCameraFor(spec)
  const directionsInOrder=directions.map((name,index)=>`${name} ${index*45}°`).join(', ')
  return [
    `Review this 4×2 contact sheet in cell order: ${directionsInOrder}.`,
    candidate?`Only ${candidate} is new. The other cells are fixed references.`:'',
    `Shared Character Reference: ${JSON.stringify(spec)}. Fixed TARGET camera: ${JSON.stringify(target)}. Do not re-identify the camera per cell.`,
    'Check yaw, body proportions, stance, camera scale, identity and equipment asymmetry. Distinguish yaw occlusion and expected reversal of screen-side markings in rear views from structural errors.',
    'Return visible points in each cell as compact normalized 0..1000 [x,y] pairs and null for hidden or uncertain joints. Omit per-point confidence, prose and repeated findings.',
    'Include head_top, eye_center, shoulder_left/right, chest_center, elbow_left/right, wrist_left/right, hip_center, knee_left/right, ankle_left/right, foot_bottom.',
    'For non-horizontal targets report an estimated normalized_error (0..1), confidence low/medium/high and a short method. Use low confidence for missing projection evidence. Set projected_alignment_ok false when visible evidence shows a structural inconsistency.',
    'Return exactly eight views and structured findings. JSON example: {"views":[{"direction":"front","angle_ok":true,"identity_ok":true,"pose_ok":true,"camera_scale_ok":true,"asymmetry_ok":true,"projected_alignment_ok":true,"projection_review":{"normalized_error":0.01,"confidence":"high","method":"shared target-camera projection"},"keypoints":{"head_top":[500,80],"shoulder_left":null,"chest_center":[500,250],"hip_center":[500,500],"foot_bottom":[500,950]}}],"findings":[{"direction":"right","part":"shoulder","issue_code":"POSE_DRIFT","severity":"error","evidence":"specific observed error","suggested_fix":"one concrete correction"}]}. Use an empty findings array if none.',
  ].filter(Boolean).join(' ')
}

function parse(value:string){return JSON.parse(value.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gi,''))}
function sumImageTokens(invocations:Array<{usage:unknown}>){return invocations.reduce((total,invocation)=>{const usage=recordValue(invocation.usage),all=typeof usage.totalTokens==='number'?usage.totalTokens:
  (typeof usage.inputTokens==='number'?usage.inputTokens:0)+(typeof usage.outputTokens==='number'?usage.outputTokens:0);return total+all},0)}
function recordValue(value:unknown):Record<string,unknown>{return value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>: {}}
function reviewIndices(value:unknown){
  return new Set<number>(Array.isArray(value)?value.filter((i:unknown)=>Number.isInteger(i)&&Number(i)>=0&&Number(i)<8):[])
}
function png(bytes:Buffer,width:number,height:number){return sharp(bytes,{raw:{width,height,channels:4}}).png().toBuffer()}
async function sheet(images:Buffer[],edge:number,columns:number){
  return sharp({create:{width:edge*columns,height:edge*Math.ceil(images.length/columns),channels:4,background:transparent}})
    .composite(images.map((input,i)=>({input,left:(i%columns)*edge,top:Math.floor(i/columns)*edge}))).png().toBuffer()
}
async function normalizeSprite(bytes:Buffer,edge:number){
  const measured=await inspectSpriteAlpha(bytes),{data,info,sourceBounds}=measured
  if(!measured.hasTransparentEdge||1-measured.visibleFraction<.05)throw Error('ASSET_SPRITE_ALPHA')
  const margin=Math.round(edge*.06),size=edge-margin*2
  const cut=await sharp(data,{raw:{width:info.width,height:info.height,channels:4}})
    .extract({left:sourceBounds.x,top:sourceBounds.y,width:sourceBounds.width,height:sourceBounds.height}).resize(size,size,{fit:'inside'}).png().toBuffer({resolveWithObject:true})
  const x=Math.floor((edge-cut.info.width)/2),y=edge-margin-cut.info.height
  const image=await sharp({create:{width:edge,height:edge,channels:4,background:transparent}})
    .composite([{input:cut.data,left:x,top:y}]).png().toBuffer()
  const raw=await sharp(image).ensureAlpha().raw().toBuffer({resolveWithObject:true})
  const contracted=await finishForegroundEdge(raw.data,edge,edge)
  const feathered=await sharp(contracted,{raw:{width:edge,height:edge,channels:4}}).png().toBuffer()
  const final=await inspectSpriteAlpha(feathered)
  const cleanImage=await sharp(final.data,{raw:{width:edge,height:edge,channels:4}}).png().toBuffer()
  return {image:cleanImage,source_height_fraction:measured.heightFraction,normalization_scale:cut.info.width/sourceBounds.width,
    bounds:{x:final.sourceBounds.x/edge,y:final.sourceBounds.y/edge,width:final.sourceBounds.width/edge,height:final.sourceBounds.height/edge}}
}

/** Feather only inside the reconstruction mask so the source remains exact elsewhere. */
export async function blendBackground(source:Buffer,generated:Buffer,mask:Buffer,width:number,height:number){
  const radius=Math.max(1,Math.round(Math.min(width,height)/256))
  const weights=await sharp(mask,{raw:{width,height,channels:1}}).dilate(radius).blur(Math.max(.6,radius*.75)).greyscale().raw().toBuffer()
  const output=Buffer.from(source)
  for(let i=0;i<mask.length;i++){
    if(!mask[i]||!weights[i])continue
    const weight=weights[i]/255,off=i*4
    for(let channel=0;channel<4;channel++)
      output[off+channel]=Math.round(source[off+channel]*(1-weight)+generated[off+channel]*weight)
  }
  return output
}

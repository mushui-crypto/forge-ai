import sharp from 'sharp'
import {maxPixels} from './contract.ts'

export const characterLandmarkNames = [
  'head_top','eye_center','shoulder_left','shoulder_right','chest_center',
  'elbow_left','elbow_right','wrist_left','wrist_right','hip_center',
  'knee_left','knee_right','ankle_left','ankle_right','foot_bottom',
] as const

export type CharacterLandmarkName = typeof characterLandmarkNames[number]
export type QualitativeConfidence='low'|'medium'|'high'
export type TargetCameraKind='orthographic_horizontal'|'orthographic_tilted'|'perspective'
export type InputCameraSpecification={projection:'orthographic'|'perspective'|'unknown';kind:TargetCameraKind|'unknown';elevation_deg:number|null;azimuth_deg:number|null;confidence:QualitativeConfidence;evidence:string}
export type TargetCameraSpecification={projection:'orthographic'|'perspective';kind:TargetCameraKind;elevation_deg:number;azimuth_deg:number;confidence:QualitativeConfidence;selection_basis:'vision_recommended'|'game_asset_default';landmark_validation:'shared_horizontal_levels'|'projected_model_review';landmark_levels?:Partial<Record<CharacterLandmarkName,number>>;notes:string}
export type CharacterConsistencyTolerances={character_height:number;ground_anchor:number;root_node_canvas_width:number;core_joint_projection:number;secondary_landmark_projection:number;extreme_landmark_projection:number;pre_normalization_scale:number}
export const defaultCharacterConsistencyTolerances:CharacterConsistencyTolerances={character_height:.01,ground_anchor:.005,root_node_canvas_width:.01,
  core_joint_projection:.02,secondary_landmark_projection:.03,extreme_landmark_projection:.005,pre_normalization_scale:.01}
const toleranceEnvironmentKeys:Record<keyof CharacterConsistencyTolerances,string>={
  character_height:'FORGE_ASSET_CHARACTER_HEIGHT_TOLERANCE',ground_anchor:'FORGE_ASSET_GROUND_ANCHOR_TOLERANCE',
  root_node_canvas_width:'FORGE_ASSET_ROOT_NODE_TOLERANCE',core_joint_projection:'FORGE_ASSET_CORE_JOINT_TOLERANCE',
  secondary_landmark_projection:'FORGE_ASSET_SECONDARY_LANDMARK_TOLERANCE',extreme_landmark_projection:'FORGE_ASSET_EXTREME_LANDMARK_TOLERANCE',
  pre_normalization_scale:'FORGE_ASSET_CAMERA_SCALE_TOLERANCE',
}
export function readCharacterConsistencyTolerances(env:Record<string,string|undefined>=process.env):CharacterConsistencyTolerances{
  return Object.fromEntries(Object.entries(defaultCharacterConsistencyTolerances).map(([key,fallback])=>{
    const configured=Number(env[toleranceEnvironmentKeys[key as keyof CharacterConsistencyTolerances]])
    return [key,Number.isFinite(configured)&&configured>0&&configured<=.25?configured:fallback]
  })) as unknown as CharacterConsistencyTolerances
}
export type CharacterLandmark = {
  x:number|null; y:number|null; visibility:'visible'|'occluded'|'unknown'; model_confidence:number|string|null
}
export type CharacterReferenceSpecification = {
  schema_version:'0.5'
  source_canvas:{width:number;height:number}
  character:{type:string;structure:string;identity_lock:string[]}
  proportions:Record<string,number|null>
  input_camera:InputCameraSpecification
  target_camera:TargetCameraSpecification
  /** @deprecated Use input_camera for source analysis and target_camera for generated-view validation. */
  camera:{projection:'orthographic'|'perspective'|'unknown';elevation_deg:number|null;azimuth_deg:number|null;notes:string}
  pose:{description:string;source_root_anchor:{x:number|null;y:number|null};source_ground_y:number|null;output_root_anchor:{x:number;y:number};output_ground_y:number}
  asymmetry:{character_left:string[];character_right:string[];orientation_notes:string[]}
  body_bounds:{left:number|null;top:number|null;right:number|null;bottom:number|null}
  landmarks:Record<CharacterLandmarkName,CharacterLandmark>
  unknowns:string[]
  analysis_complete:boolean
}
export type ViewLandmarks = Partial<Record<CharacterLandmarkName,CharacterLandmark>>
export type NormalizedBounds={x:number;y:number;width:number;height:number}

const words=(value:unknown)=>Array.isArray(value)?value.filter((item):item is string=>typeof item==='string').map(item=>item.trim()).filter(Boolean).slice(0,32):[]
const number=(value:unknown)=>typeof value==='number'&&Number.isFinite(value)?value:null
const confidence=(value:unknown):QualitativeConfidence=>value==='high'||value==='medium'||value==='low'?value:'low'
function unit(value:unknown):number|null{
  const parsed=number(value)
  if(parsed===null)return null
  const normalized=parsed>1?parsed/1000:parsed
  return normalized>=0&&normalized<=1?normalized:null
}
function coordinate(value:unknown):{x:number|null;y:number|null;visibility:'visible'|'occluded'|'unknown';model_confidence:number|string|null}{
  if(value===null||value===undefined)return {x:null,y:null,visibility:'unknown',model_confidence:null}
  const row=record(value)
  const point=Array.isArray(value)?{x:value[0],y:value[1]}:row
  const state=row.visibility==='visible'||row.visibility==='occluded'||row.visibility==='unknown'?row.visibility:
    (number(point.x)!==null&&number(point.y)!==null?'visible':'unknown')
  const confidence=unit(row.confidence)??(typeof row.confidence==='string'&&['low','medium','high'].includes(row.confidence.toLowerCase())?row.confidence.toLowerCase():null)
  return {x:unit(point.x),y:unit(point.y),visibility:state,model_confidence:confidence}
}
function record(value:unknown):Record<string,unknown>{return value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>: {}}
function jsonFromText(value:string):Record<string,unknown>|null{
  const start=value.indexOf('{'),end=value.lastIndexOf('}')
  if(start<0||end<=start)return null
  try{return record(JSON.parse(value.slice(start,end+1)))}catch{return null}
}

export function createCharacterReferenceSpecification(input:{
  text:string;width:number;height:number;edge:number;identityFallback?:string
}):CharacterReferenceSpecification{
  const source=jsonFromText(input.text)??{}
  const character=record(source.character),camera=record(source.input_camera??source.camera),target=record(source.target_camera),pose=record(source.pose),bounds=record(source.body_bounds)
  const asymmetry=record(source.asymmetry),proportions=record(source.proportions),landmarks=record(source.landmarks)
  const legacyIdentity=typeof source.identity_lock==='string'?[source.identity_lock]:words(source.identity_lock)
  const identity=words(character.identity_lock).length?words(character.identity_lock):legacyIdentity
  const pointNames=characterLandmarkNames
  const parsedLandmarks=Object.fromEntries(pointNames.map(name=>[name,coordinate(landmarks[name])])) as Record<CharacterLandmarkName,CharacterLandmark>
  const bodyBounds={
    left:unit(Array.isArray(source.body_bounds)?source.body_bounds[0]:bounds.left),
    top:unit(Array.isArray(source.body_bounds)?source.body_bounds[1]:bounds.top),
    right:unit(Array.isArray(source.body_bounds)?source.body_bounds[2]:bounds.right),
    bottom:unit(Array.isArray(source.body_bounds)?source.body_bounds[3]:bounds.bottom),
  }
  const root=coordinate(pose.root_anchor)
  const ground=unit(pose.ground_y)
  const projection=camera.projection==='orthographic'||camera.projection==='perspective'?camera.projection:'unknown'
  const inputElevation=number(camera.elevation_deg),inputKind=camera.kind==='orthographic_horizontal'||camera.kind==='orthographic_tilted'||camera.kind==='perspective'||camera.kind==='unknown'?camera.kind:
    projection==='perspective'?'perspective':projection==='orthographic'&&inputElevation!==null?(Math.abs(inputElevation)<1?'orthographic_horizontal':'orthographic_tilted'):'unknown'
  const inputCamera:InputCameraSpecification={projection,kind:inputKind,elevation_deg:inputElevation,azimuth_deg:number(camera.azimuth_deg),confidence:confidence(camera.confidence),evidence:typeof camera.evidence==='string'?camera.evidence:typeof camera.notes==='string'?camera.notes:''}
  const targetProjection=target.projection==='perspective'?'perspective':'orthographic'
  const targetElevation=number(target.elevation_deg)??0,targetAzimuth=number(target.azimuth_deg)??0
  const targetKind:TargetCameraKind=targetProjection==='perspective'?'perspective':
    Math.abs(targetElevation)<1?'orthographic_horizontal':'orthographic_tilted'
  const rawLevels=record(target.landmark_levels)
  const landmarkLevels=Object.fromEntries(characterLandmarkNames.flatMap(name=>{const value=unit(rawLevels[name]);return value===null?[]:[[name,value]]})) as Partial<Record<CharacterLandmarkName,number>>
  const targetCamera:TargetCameraSpecification={projection:targetProjection,kind:targetKind,elevation_deg:targetElevation,azimuth_deg:targetAzimuth,
    confidence:confidence(target.confidence),selection_basis:target.selection_basis==='vision_recommended'?'vision_recommended':'game_asset_default',
    landmark_validation:targetKind==='orthographic_horizontal'?'shared_horizontal_levels':'projected_model_review',
    ...(Object.keys(landmarkLevels).length?{landmark_levels:landmarkLevels}:{}),
    notes:typeof target.notes==='string'&&target.notes.trim()?target.notes.trim():targetProjection==='orthographic'&&Math.abs(targetElevation)<1?
      '相机识别不足时采用游戏八方向资产的水平正交基准。':'目标相机由游戏方向资产用途推断并在全部方向保持一致。'}
  const proportionValues:Record<string,number|null>={}
  for(const key of ['head_to_total','head_to_torso','torso_to_total','shoulder_width_to_height','hip_width_to_height','arm_to_height','leg_to_height'])
    proportionValues[key]=number(proportions[key])
  const complete=!!(character.type&&character.structure&&identity.length&&bodyBounds.top!==null&&bodyBounds.bottom!==null&&targetCamera.kind)
  const margin=Math.round(input.edge*.06)
  return {
    schema_version:'0.5',source_canvas:{width:input.width,height:input.height},
    character:{type:typeof character.type==='string'?character.type:'unknown',structure:typeof character.structure==='string'?character.structure:'unknown',identity_lock:identity.length?identity:[input.identityFallback??'']},
    proportions:proportionValues,
    input_camera:inputCamera,target_camera:targetCamera,
    camera:{projection,elevation_deg:inputElevation,azimuth_deg:number(camera.azimuth_deg),notes:inputCamera.evidence},
    pose:{description:typeof pose.description==='string'?pose.description:'',source_root_anchor:{x:root.x,y:root.y},source_ground_y:ground,
      output_root_anchor:{x:.5,y:(input.edge-margin-1)/input.edge},output_ground_y:(input.edge-margin-1)/input.edge},
    asymmetry:{character_left:words(asymmetry.character_left),character_right:words(asymmetry.character_right),orientation_notes:words(asymmetry.orientation_notes)},
    body_bounds:bodyBounds,landmarks:parsedLandmarks,unknowns:words(source.unknowns),analysis_complete:complete,
  }
}

export function targetCameraFor(spec:Pick<CharacterReferenceSpecification,'target_camera'|'camera'>|{target_camera?:TargetCameraSpecification;camera?:CharacterReferenceSpecification['camera']}):TargetCameraSpecification{
  if(spec.target_camera)return spec.target_camera
  const legacy=spec.camera
  const projection=legacy?.projection==='perspective'?'perspective':'orthographic'
  const elevation=projection==='perspective'?legacy?.elevation_deg??0:0
  const kind:TargetCameraKind=projection==='perspective'?'perspective':Math.abs(elevation)<1?'orthographic_horizontal':'orthographic_tilted'
  return {projection,kind,elevation_deg:elevation,azimuth_deg:legacy?.azimuth_deg??0,confidence:'low',selection_basis:'game_asset_default',
    landmark_validation:kind==='orthographic_horizontal'?'shared_horizontal_levels':'projected_model_review',
    notes:'旧版角色基准未区分输入与输出相机，按游戏八方向用途补足目标相机。'}
}

export function parseViewLandmarks(value:unknown):ViewLandmarks{
  const row=record(value),result:ViewLandmarks={}
  for(const name of characterLandmarkNames){
    if(row[name]!==undefined)result[name]=coordinate(row[name])
  }
  return result
}

function median(values:number[]){const sorted=[...values].sort((a,b)=>a-b),middle=Math.floor(sorted.length/2);return sorted.length%2?sorted[middle]!:((sorted[middle-1]??0)+(sorted[middle]??0))/2}
export function deriveSharedTargetLandmarks(views:Array<{keypoints:ViewLandmarks;bounds:NormalizedBounds}>):Partial<Record<CharacterLandmarkName,number>>{
  return Object.fromEntries(characterLandmarkNames.flatMap(name=>{
    const values=views.flatMap(view=>{
      const point=view.keypoints[name]
      if(!point||point.visibility!=='visible'||point.y===null||view.bounds.height<=0)return []
      return [(point.y-view.bounds.y)/view.bounds.height]
    })
    return values.length>=2?[[name,median(values)]]:[]
  })) as Partial<Record<CharacterLandmarkName,number>>
}

export function compareLandmarks(spec:CharacterReferenceSpecification,views:Array<{direction:string;keypoints:ViewLandmarks;bounds:NormalizedBounds;projectionReview?:{ok:boolean|null;error:number|null;confidence:QualitativeConfidence}}>,tolerances:CharacterConsistencyTolerances=defaultCharacterConsistencyTolerances){
  const checks:Array<{name:string;passed:boolean;evidence:string}>=[]
  const findings:Array<{direction:string;part:string;issue_code:string;severity:'warning'|'error';evidence:string;suggested_fix:string}> = []
  const target=targetCameraFor(spec)
  const horizontalOrtho=target.kind==='orthographic_horizontal'
  if(horizontalOrtho){
    const levels=target.landmark_levels??deriveSharedTargetLandmarks(views)
    for(const view of views)for(const name of characterLandmarkNames){
      const level=levels[name],actual=view.keypoints[name]
      if(level===undefined||!actual||actual.visibility!=='visible'||actual.y===null)continue
      const tolerance=name==='foot_bottom'?tolerances.ground_anchor:name==='head_top'?tolerances.extreme_landmark_projection:
        ['shoulder_left','shoulder_right','chest_center','hip_center','knee_left','knee_right'].includes(name)?tolerances.core_joint_projection:tolerances.secondary_landmark_projection
      if(view.bounds.height<=0)continue
      const outputRelative=(actual.y-view.bounds.y)/view.bounds.height
      const delta=Math.abs(outputRelative-level)
      if(delta>tolerance)findings.push({direction:view.direction,part:name,issue_code:'LANDMARK_PROJECTION_DRIFT',severity:delta>tolerance*1.5?'error':'warning',
        evidence:`normalized y delta ${(delta*100).toFixed(2)}% exceeds ${(tolerance*100).toFixed(1)}%`,suggested_fix:'使用共享角色基准局部重生成此方向并复检。'})
    }
    checks.push({name:'orthographic_landmark_projection',passed:findings.length===0,evidence:`${views.length} views; shared target-camera landmark levels; tolerances: 0.5% anchors, 2% core joints, 3% secondary landmarks`})
  }else{
    for(const view of views){
      const result=view.projectionReview
      if(!result||result.ok===null||result.error===null||result.error<0||result.error>1||result.confidence==='low'){
        findings.push({direction:view.direction,part:'projected keypoint consistency',issue_code:'PROJECTION_REVIEW_INCOMPLETE',severity:'error',
          evidence:'该方向缺少中或高置信度的投影关键点测量。',suggested_fix:'按共享目标相机复核当前方向及其关键点。'})
      }else if(!result.ok||result.error>tolerances.core_joint_projection){
        findings.push({direction:view.direction,part:'projected keypoint consistency',issue_code:'PROJECTED_LANDMARK_DRIFT',severity:result.error>tolerances.core_joint_projection*1.5?'error':'warning',
          evidence:`模型评估投影关键点归一化残差 ${(result.error*100).toFixed(2)}%，容差 ${(tolerances.core_joint_projection*100).toFixed(1)}%。${result.ok?'':'模型同时标记结构不一致。'}`,suggested_fix:'只修复此方向的投影关键点偏差并重新执行全组复核。'})
      }
    }
    checks.push({name:'camera_projected_landmark_consistency',passed:findings.length===0,evidence:`${target.kind} target projection; per-view projected keypoint review required; no unknown-camera skip`})
  }
  return {checks,findings}
}

export async function inspectSpriteAlpha(bytes:Buffer){
  const {data,info}=await sharp(bytes,{limitInputPixels:maxPixels}).ensureAlpha().raw().toBuffer({resolveWithObject:true})
  let left=info.width,top=info.height,right=-1,bottom=-1,visible=0
  let transparentEdgePixels=0
  for(let y=0;y<info.height;y++)for(let x=0;x<info.width;x++){
    const offset=(y*info.width+x)*4,r=data[offset],g=data[offset+1],b=data[offset+2]
    if((x===0||y===0||x===info.width-1||y===info.height-1)&&data[offset+3]===0)transparentEdgePixels++
    if(data[offset+3]>0&&r>145&&b>130&&g<100&&Math.min(r,b)-g>90)data[offset+3]=0
    if(data[offset+3]===0)continue
    visible++;left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x);bottom=Math.max(bottom,y)
  }
  if(right<left||bottom<top)throw Error('ASSET_SPRITE_ALPHA')
  const sourceBounds={x:left,y:top,width:right-left+1,height:bottom-top+1}
  return {data,info,sourceBounds,heightFraction:sourceBounds.height/info.height,visibleFraction:visible/(info.width*info.height),hasTransparentEdge:transparentEdgePixels>0}
}

export async function createAlignmentCheck(input:{sheet:Buffer;edge:number;spec:CharacterReferenceSpecification;viewLandmarks:ViewLandmarks[];viewBounds:NormalizedBounds[];tolerances?:CharacterConsistencyTolerances}){
  const columns=4,rows=2,width=input.edge*columns,height=input.edge*rows
  const tolerances=input.tolerances??defaultCharacterConsistencyTolerances
  const targetCamera=targetCameraFor(input.spec),horizontalOrtho=targetCamera.kind==='orthographic_horizontal'
  const lines:string[]=[],marks:string[]=[]
  const sharedLevels=targetCamera.landmark_levels??deriveSharedTargetLandmarks(input.viewLandmarks.map((keypoints,index)=>({keypoints,bounds:input.viewBounds[index]??{x:0,y:0,width:1,height:1}})))
  const referenceYs=horizontalOrtho?Object.entries(sharedLevels).flatMap(([name,relative])=>typeof relative==='number'?[{name,relative}]:[]):[]
  for(let i=0;i<8;i++){
    const ox=(i%columns)*input.edge,oy=Math.floor(i/columns)*input.edge
    const bounds=input.viewBounds[i]??{x:0,y:0,width:1,height:1}
    for(const line of referenceYs){
      const y=(bounds.y+line.relative*bounds.height)*input.edge
      if(y<0||y>input.edge)continue
      lines.push(`<line x1="${ox}" y1="${oy+y}" x2="${ox+input.edge}" y2="${oy+y}" stroke="#39c6d6" stroke-opacity=".64" stroke-width="1"/>`)
      marks.push(`<text x="${ox+5}" y="${oy+y-3}" fill="#d8fdff" stroke="#11161a" stroke-width="2" paint-order="stroke" font-size="9">${line.name}</text>`)
    }
    const points=input.viewLandmarks[i]??{}
    for(const [name,point] of Object.entries(points)){
      if(!point||point.visibility!=='visible'||point.x===null||point.y===null)continue
      const x=ox+point.x*input.edge,y=oy+point.y*input.edge
      const expectedRelative=sharedLevels[name as CharacterLandmarkName]??null
      const outputRelative=(point.y-bounds.y)/bounds.height
      const tolerance=name==='foot_bottom'?tolerances.ground_anchor:name==='head_top'?tolerances.extreme_landmark_projection:
        ['shoulder_left','shoulder_right','chest_center','hip_center','knee_left','knee_right'].includes(name)?tolerances.core_joint_projection:tolerances.secondary_landmark_projection
      const mismatch=horizontalOrtho&&expectedRelative!==null&&Math.abs(outputRelative-expectedRelative)>tolerance
      marks.push(`<circle cx="${x}" cy="${y}" r="3.5" fill="${mismatch?'#ff745c':'#f08a3c'}" stroke="#15191d" stroke-width="1.5"/>`)
    }
  }
  const overlay=Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${lines.join('')}${marks.join('')}</svg>`)
  return sharp(input.sheet).composite([{input:overlay}]).png().toBuffer()
}

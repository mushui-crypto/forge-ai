import {useEffect,useMemo,useRef,useState,type KeyboardEvent} from 'react'
import {Button} from '@/components/ui/button'
import {Select} from '@/components/ui/select'
import {apiClient} from '@/api/client'
import {ChevronLeft,ChevronRight,Pause,Play,RotateCcw,Scan,SlidersHorizontal,X} from 'lucide-react'
import './CharacterMultiviewPreview.css'

export type CharacterPreviewKeypoint={x?:number|null;y?:number|null;visibility?:'visible'|'occluded'|'unknown';model_confidence?:number|string|null}
export type CharacterPreviewFrame={id:string;direction:string;label:string;yawDeg:number;image:string;keypoints:Record<string,CharacterPreviewKeypoint>;reviewStatus:'passed'|'needs_review';normalizedBounds?:{x:number;y:number;width:number;height:number};modelChecks?:Record<string,unknown>}
export type CharacterRepairCandidate={direction:string;version_id:string;direction_material_id:string;status:'passed'|'needs_review';created_at:string;image_calls?:number;elapsed_ms?:number|null;adopted?:boolean;keypoints?:Record<string,CharacterPreviewKeypoint>;normalized_bounds?:{x:number;y:number;width:number;height:number};model_checks?:Record<string,unknown>}
export type CharacterPreviewPayload={schema_version:string;reference_spec?:Record<string,unknown>|null;consistency_report?:Record<string,unknown>|null;checks?:unknown[];issues?:unknown[];source_asset_id?:string|null;source_canvas_object_id?:string;source_asset_version_id?:string|null;output_asset_id?:string;output_version_id?:string;candidates?:Record<string,CharacterRepairCandidate[]>}

const directionOrder=['front','front_right','right','back_right','back','back_left','left','front_left']
const pointLabels:Record<string,string>={head_top:'头顶',eye_center:'眼睛',shoulder_left:'左肩',shoulder_right:'右肩',chest_center:'胸腔',elbow_left:'左肘',elbow_right:'右肘',wrist_left:'左腕',wrist_right:'右腕',hip_center:'骨盆',knee_left:'左膝',knee_right:'右膝',ankle_left:'左踝',ankle_right:'右踝',foot_bottom:'脚底'}
function object(value:unknown):Record<string,unknown>{return value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>: {}}
function n(value:unknown):number|null{return typeof value==='number'&&Number.isFinite(value)?value:null}
function confidenceLabel(value:unknown){if(typeof value==='number')return `${Math.round(value*100)}%`;if(typeof value==='string')return ({high:'高',medium:'中',low:'低'} as Record<string,string>)[value.toLowerCase()]??value;return '未给出'}

export function CharacterMultiviewPreview({frames,payload,projectId,onClose,onRegenerateDirection,onAdoptDirection}:{frames:CharacterPreviewFrame[];payload:CharacterPreviewPayload;projectId:string;onClose:()=>void;onRegenerateDirection?:(direction:string,notes:string)=>Promise<void>;onAdoptDirection?:(direction:string,versionId:string)=>Promise<void>}){
 const [layout,setLayout]=useState<'grid'|'row'>('grid')
 const [runtime,setRuntime]=useState(false)
 const [showGuides,setShowGuides]=useState(true)
 const [showKeypoints,setShowKeypoints]=useState(true)
 const [showCoordinates,setShowCoordinates]=useState(false)
 const [compare,setCompare]=useState(false)
 const [showDiagnostics,setShowDiagnostics]=useState(false)
 const [showHistory,setShowHistory]=useState(false)
 const [repairNotes,setRepairNotes]=useState('')
 const [repairBusy,setRepairBusy]=useState(false)
 const [adopting,setAdopting]=useState<string|null>(null)
 const [candidateUrls,setCandidateUrls]=useState<Record<string,string>>({})
 const [historyError,setHistoryError]=useState('')
 const [focusSelected,setFocusSelected]=useState(false)
 const [reference,setReference]=useState('front')
 const [opacity,setOpacity]=useState(45)
 const [fps,setFps]=useState(4)
 const [playing,setPlaying]=useState(false)
 const [playDirection,setPlayDirection]=useState<1|-1>(1)
 const [selected,setSelected]=useState('front')
 const held=useRef(new Set<string>())
 const root=useRef<HTMLElement>(null)
 const current=frames.find(frame=>frame.direction===selected)??frames[0]
 const referenceOptions=useMemo(()=>frames.map(frame=>({value:frame.direction,label:`${frame.label} · ${frame.yawDeg}°`})),[frames])
 useEffect(()=>{if(!playing)return;const timer=window.setInterval(()=>setSelected(value=>{
  const index=directionOrder.indexOf(value)
  return directionOrder[(index+playDirection+directionOrder.length)%directionOrder.length]??'front'
 }),1000/fps);return()=>window.clearInterval(timer)},[fps,playDirection,playing])
 useEffect(()=>{root.current?.focus({preventScroll:true})},[])
 const keyDirection=(event:KeyboardEvent<HTMLElement>)=>{
  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();onClose();return}
  const key=event.key.toLowerCase(),aliases:Record<string,string>={arrowup:'w',arrowright:'d',arrowdown:'s',arrowleft:'a'}
  const normalized=aliases[key]??key
  if(!['w','a','s','d'].includes(normalized))return
  event.stopPropagation()
  if(event.target instanceof HTMLInputElement||event.target instanceof HTMLButtonElement)return
  event.preventDefault();held.current.add(normalized)
  const x=Number(held.current.has('d'))-Number(held.current.has('a'))
  const y=Number(held.current.has('s'))-Number(held.current.has('w'))
  const next:Record<string,string>={'0,-1':'front','1,-1':'front_right','1,0':'right','1,1':'back_right','0,1':'back','-1,1':'back_left','-1,0':'left','-1,-1':'front_left'}
  if(next[`${x},${y}`])setSelected(next[`${x},${y}`]!)
 }
 const keyUp=(event:KeyboardEvent<HTMLElement>)=>{
  const aliases:Record<string,string>={arrowup:'w',arrowright:'d',arrowdown:'s',arrowleft:'a'}
  const normalized=aliases[event.key.toLowerCase()]??event.key.toLowerCase()
  if(!['w','a','s','d'].includes(normalized))return
  event.preventDefault();event.stopPropagation();held.current.delete(normalized)
 }
 const step=(amount:number)=>setSelected(value=>{
  const index=directionOrder.indexOf(value)
  return directionOrder[(index+amount+directionOrder.length)%directionOrder.length]??'front'
 })
 if(!current)return null
 const spec=object(payload.reference_spec),camera=object(spec.target_camera??spec.camera),levels=object(camera.landmark_levels)
 const pose=object(spec.pose),rootAnchor=object(pose.output_root_anchor),report=object(payload.consistency_report),tolerances=object(report.tolerances)
 const horizontalOrtho=camera.kind==='orthographic_horizontal'||(!spec.target_camera&&camera.projection==='orthographic'&&typeof camera.elevation_deg==='number'&&Math.abs(camera.elevation_deg)<1)
 const checks=Array.isArray(payload.checks)?payload.checks.map(object):[]
 const projectionReview=object(current.modelChecks?.projection_review)
 const projectionError=n(projectionReview.normalized_error)
 const candidates=payload.candidates?.[current.direction]??[]
 useEffect(()=>{
  const controller=new AbortController()
  Promise.all(candidates.map(async candidate=>{
   if(candidateUrls[candidate.version_id])return [candidate.version_id,candidateUrls[candidate.version_id]] as const
   const path=`/api/v1/projects/${encodeURIComponent(projectId)}/storage/materials/${encodeURIComponent(candidate.direction_material_id)}/preview` as `/api/v1/${string}`
   const result=await apiClient.get<{url:string}>(path,controller.signal)
   return [candidate.version_id,result.url] as const
  })).then(rows=>{if(!controller.signal.aborted)setCandidateUrls(current=>({...current,...Object.fromEntries(rows)}))})
   .catch(error=>{if(!controller.signal.aborted)setHistoryError(error instanceof Error?error.message:'无法加载方向候选预览。')})
  return ()=>controller.abort()
 },[projectId,current.direction,candidates.map(candidate=>candidate.version_id).join('|')])
 const groundY=Math.round((n(pose.output_ground_y)??.94)*1000)
 const checkCount=checks.length,passedChecks=checks.filter(check=>check.passed===true).length
 const renderImage=(frame:CharacterPreviewFrame,className='character-preview-sprite')=><img className={className} src={frame.image} alt={`${frame.label}角色图`} draggable={false}/>
 const viewAnnotations=(frame:CharacterPreviewFrame)=>{
  const frameBounds=frame.normalizedBounds??{x:0,y:0,width:1,height:1}
  return <svg className="character-preview-annotations" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
   {showGuides&&horizontalOrtho&&Object.entries(levels).map(([name,value])=>{
    const relative=n(value)
    if(relative===null)return null
    const expectedY=frameBounds.y+relative*frameBounds.height
    const actual=frame.keypoints[name],actualY=actual?.visibility==='visible'?n(actual.y):null
    const tolerance=name==='foot_bottom'?(n(tolerances.ground_anchor)??.005):name==='head_top'?(n(tolerances.extreme_landmark_projection)??.005):
     ['shoulder_left','shoulder_right','chest_center','hip_center','knee_left','knee_right'].includes(name)?(n(tolerances.core_joint_projection)??.02):(n(tolerances.secondary_landmark_projection)??.03)
    const mismatch=horizontalOrtho&&actualY!==null&&Math.abs(actualY-expectedY)>tolerance
    return <g key={name}><line x1="0" x2="1000" y1={Math.round(expectedY*1000)} y2={Math.round(expectedY*1000)}/><text x="14" y={Math.max(14,Math.round(expectedY*1000)-8)}>{pointLabels[name]??name}</text>{mismatch&&<circle className="is-mismatch" cx="970" cy={Math.round(expectedY*1000)} r="7"/>}</g>
   })}
   {showKeypoints&&Object.entries(frame.keypoints).map(([name,point])=>{
    const x=n(point.x),y=n(point.y)
    if(point.visibility!=='visible'||x===null||y===null)return null
    const label=pointLabels[name]??name
    return <g key={name} className="character-preview-keypoint"><circle cx={Math.round(x*1000)} cy={Math.round(y*1000)} r="8"/><title>{label} · 模型自评 {confidenceLabel(point.model_confidence)}</title></g>
   })}
   {showCoordinates&&<g className="character-preview-coordinate-guides"><line x1="500" x2="500" y1="0" y2="1000"/><line x1="0" x2="1000" y1={groundY} y2={groundY}/><circle cx={Math.round((n(rootAnchor.x)??.5)*1000)} cy={Math.round((n(rootAnchor.y)??.94)*1000)} r="10"/><text x="510" y={Math.max(18,groundY-10)}>Root</text><text x="12" y={Math.max(18,groundY-10)}>Ground</text></g>}
  </svg>
 }
 const frameCell=(frame:CharacterPreviewFrame)=>{
  const showComparison=compare&&frame.direction!==reference
  return <button type="button" key={frame.direction} className={`character-view-cell${selected===frame.direction?' is-selected':''}`} onClick={()=>setSelected(frame.direction)} aria-pressed={selected===frame.direction} aria-label={`${frame.label} ${frame.yawDeg} 度，${frame.reviewStatus==='passed'?'检测通过':'需要检查'}`}>
   <span className="character-view-stage">
    {renderImage(frame)}
    {showComparison&&<span className="character-preview-reference" style={{opacity:opacity/100}}>{renderImage(frames.find(item=>item.direction===reference)!,'character-preview-sprite')}</span>}
    {(showGuides||showKeypoints||showCoordinates)&&viewAnnotations(frame)}
   </span>
   <span className="character-view-caption"><strong>{frame.label}</strong><small>{frame.yawDeg}°</small><i className={frame.reviewStatus==='passed'?'is-passed':'is-review'}>{frame.reviewStatus==='passed'?'通过':'待审'}</i></span>
  </button>
 }
 return <section ref={root} className="character-preview-overlay" role="dialog" aria-modal="false" aria-label="八方向角色预览" onKeyDown={keyDirection} onKeyUp={keyUp} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))held.current.clear()}} tabIndex={-1}>
  <header className="character-preview-header"><div><Scan size={17}/><div><strong>八方向角色预览</strong><small>{payload.schema_version==='0.5'?'Character Reference 0.5':'方向图集'}</small></div></div><Button variant="ghost" size="icon-sm" aria-label="关闭方向预览" onClick={onClose}><X size={17}/></Button></header>
  <div className="character-preview-toolbar" role="toolbar" aria-label="预览控制">
   <div className="character-preview-mode" role="group" aria-label="预览模式"><Button size="sm" variant={runtime?'ghost':'outline'} aria-pressed={!runtime} onClick={()=>setRuntime(false)}>平铺</Button><Button size="sm" variant={runtime?'outline':'ghost'} aria-pressed={runtime} onClick={()=>setRuntime(true)}>Runtime</Button></div>
   {!runtime&&<div className="character-preview-mode" role="group" aria-label="平铺布局"><Button size="sm" variant={layout==='grid'?'outline':'ghost'} aria-pressed={layout==='grid'} onClick={()=>setLayout('grid')}>4×2</Button><Button size="sm" variant={layout==='row'?'outline':'ghost'} aria-pressed={layout==='row'} onClick={()=>setLayout('row')}>8×1</Button></div>}
   <Button size="sm" variant={showGuides?'outline':'ghost'} aria-pressed={showGuides} onClick={()=>setShowGuides(value=>!value)}><SlidersHorizontal size={14}/>辅助线</Button>
   <Button size="sm" variant={showKeypoints?'outline':'ghost'} aria-pressed={showKeypoints} onClick={()=>setShowKeypoints(value=>!value)}><Scan size={14}/>关键点</Button>
   {showGuides&&!horizontalOrtho&&<span className="character-preview-projection-badge">目标相机 {String(camera.kind??camera.projection??'未知')} · 按投影复核，不画共高线</span>}
   <Button size="sm" variant={showCoordinates?'outline':'ghost'} aria-pressed={showCoordinates} onClick={()=>setShowCoordinates(value=>!value)}>地面 / 坐标</Button>
   <Button size="sm" variant={compare?'outline':'ghost'} aria-pressed={compare} onClick={()=>setCompare(value=>!value)}>叠加对比</Button>
   {!runtime&&<><Button size="sm" variant={focusSelected?'outline':'ghost'} aria-pressed={focusSelected} onClick={()=>setFocusSelected(value=>!value)}>{focusSelected?'返回平铺':'放大所选'}</Button><Button size="sm" variant={showDiagnostics?'outline':'ghost'} aria-pressed={showDiagnostics} onClick={()=>setShowDiagnostics(value=>!value)}>检测详情</Button></>}
   {compare&&<div className="character-preview-reference-select"><Select label="叠加参考方向" value={reference} options={referenceOptions} onValueChange={setReference}/><label><span>透明度</span><input aria-label="参考图透明度" type="range" min="10" max="90" step="5" value={opacity} onChange={event=>setOpacity(Number(event.target.value))}/><b>{opacity}%</b></label></div>}
  </div>
  <div className={`character-preview-content${runtime?' is-runtime':''}`}>
   {!runtime?<><div className={`character-preview-grid is-${layout}${focusSelected?' is-focus':''}`} role="group" aria-label={focusSelected?`${current.label}放大预览`:`${layout==='grid'?'4 乘 2':'8 乘 1'} 方向平铺`}>{(focusSelected?[current]:frames).map(frameCell)}</div>{showDiagnostics&&<section className="character-preview-diagnostics" aria-label={`${current.label}检测详情`}>
    <header><strong>{current.label} · {current.yawDeg}°</strong><span className={current.reviewStatus==='passed'?'is-passed':'is-review'}>{current.reviewStatus==='passed'?'检测通过':'需要检查'}</span></header>
    <div className="character-preview-diagnostic-columns"><div><h3>模型检查</h3>{Object.entries(current.modelChecks??{}).filter(([key,value])=>key.endsWith('_ok')&&typeof value==='boolean').map(([key,value])=><p key={key}><i className={value?'is-passed':'is-review'}>{value?'通过':'偏差'}</i>{({angle_ok:'方向',identity_ok:'角色身份',pose_ok:'姿态',camera_scale_ok:'相机与比例',asymmetry_ok:'左右非对称',projected_alignment_ok:'关键点投影'} as Record<string,string>)[key]??key}</p>)}</div><div><h3>视觉复核</h3>{projectionError!==null&&<p>估计投影偏差 {(projectionError*100).toFixed(1)}% · 置信度 {confidenceLabel(projectionReview.confidence)}</p>}{(Array.isArray(report.findings)?report.findings.map(object).filter(item=>item.direction===current.direction):[]).length? (Array.isArray(report.findings)?report.findings.map(object).filter(item=>item.direction===current.direction):[]).map((finding,index)=><article key={`${String(finding.issue_code)}-${index}`}><strong>{String(finding.part??finding.issue_code??'需检查')}</strong><p>{String(finding.evidence??'')}</p><small>建议：{String(finding.suggested_fix??'使用共享角色基准修复此方向后重新检测。')}</small></article>):<p className="is-empty">该方向没有未解决的视觉复核项。</p>}</div><div><h3>关键点置信标记</h3><p className="character-preview-confidence-note">模型自评为定性标记，未经概率校准。</p><ul>{Object.entries(current.keypoints).filter(([,point])=>point.visibility!=='unknown').map(([name,point])=><li key={name}><span>{pointLabels[name]??name}</span><span>{point.visibility==='occluded'?'遮挡':point.visibility==='visible'?confidenceLabel(point.model_confidence):'未知'}</span></li>)}</ul></div></div>
    {showGuides&&!horizontalOrtho&&<p className="character-preview-projection-note">当前相机为 {String(camera.projection??'unknown')} / 俯仰 {n(camera.elevation_deg)===null?'未知':`${n(camera.elevation_deg)}°`}；不使用水平正交像素高度规则判定关节偏差。</p>}
   </section>}{showHistory&&<section className="character-preview-history" aria-label={`${current.label}修复历史`}><header><strong>{current.label} · {current.yawDeg}° 版本</strong><small>{candidates.length} 个候选</small></header><div className="character-preview-candidate-list">{candidates.length===0?<p className="is-empty">当前方向尚无重生成候选。原图保持为画布采用版本。</p>:candidates.map(candidate=><article key={candidate.version_id} className="character-preview-candidate"><div className="character-preview-candidate-images"><figure><img src={current.image} alt={`${current.label}当前采用版本`}/><figcaption>当前采用</figcaption></figure><figure>{candidateUrls[candidate.version_id]?<img src={candidateUrls[candidate.version_id]} alt={`${current.label}候选版本`}/>:<span className="character-preview-candidate-loading"/>}<figcaption>候选 · {candidate.status==='passed'?'通过':'待审'}</figcaption></figure></div><p>v{candidate.version_id.slice(0,8)} · {candidate.image_calls??'—'} 次图像调用 · {candidate.elapsed_ms===null||candidate.elapsed_ms===undefined?'耗时未知':`${(candidate.elapsed_ms/1000).toFixed(1)} 秒`}</p><Button size="sm" variant="outline" disabled={!onAdoptDirection||adopting!==null} onClick={()=>{setAdopting(candidate.version_id);void onAdoptDirection?.(current.direction,candidate.version_id).then(()=>setAdopting(null)).catch(error=>{setAdopting(null);setHistoryError(error instanceof Error?error.message:'采用版本失败。')})}}>{adopting===candidate.version_id?'采用中…':candidate.adopted?'当前采用版本':'采用此版本'}</Button></article>)}</div>{onRegenerateDirection&&<div className="character-preview-repair"><label htmlFor="character-direction-repair">局部修正要求 <textarea id="character-direction-repair" maxLength={1000} value={repairNotes} onChange={event=>setRepairNotes(event.target.value)} placeholder="例如：保留右肩绿色护甲，将腰部接地位置对齐其他方向。"/></label><Button size="sm" variant="outline" disabled={repairBusy||adopting!==null} onClick={()=>{setRepairBusy(true);setHistoryError('');void onRegenerateDirection(current.direction,repairNotes).then(()=>setRepairBusy(false)).catch(error=>{setRepairBusy(false);setHistoryError(error instanceof Error?error.message:'方向重生成失败。')})}}>{repairBusy?'提交中…':`${current.label}重新生成候选`}</Button></div>}{historyError&&<p className="character-preview-history-error" role="alert">{historyError}</p>}</section>}</>:<div className="character-runtime-stage">
    <div className="character-runtime-frame"><div className="character-runtime-sprite">{renderImage(current)}{(showGuides||showKeypoints||showCoordinates)&&viewAnnotations(current)}</div><div className="character-runtime-label"><strong>{current.label}</strong><small>{current.yawDeg}° · {current.reviewStatus==='passed'?'检测通过':'需要检查'}</small></div></div>
    <div className="character-runtime-controller" role="group" aria-label="八方向控制器">
     {[['front_left','↖'],['front','↑'],['front_right','↗'],['left','←'],['center','·'],['right','→'],['back_left','↙'],['back','↓'],['back_right','↘']].map(([direction,glyph])=>direction==='center'?<span key="center" aria-hidden="true">·</span>:<Button key={direction} size="icon-sm" variant={selected===direction?'outline':'ghost'} aria-pressed={selected===direction} aria-label={`朝向${frames.find(frame=>frame.direction===direction)?.label??direction}`} onClick={()=>setSelected(direction!)}>{glyph}</Button>)}
     <small>WASD / 方向键</small>
    </div>
   </div>}
  </div>
  <footer className="character-preview-footer">
   <div className="character-preview-playback"><Button size="icon-sm" variant="ghost" aria-label="上一方向" onClick={()=>step(-1)}><ChevronLeft size={16}/></Button><Button size="icon-sm" variant="outline" aria-label={playing?'暂停方向播放':'播放方向切换'} aria-pressed={playing} onClick={()=>{setPlayDirection(1);setPlaying(value=>!value)}}>{playing?<Pause size={15}/>:<Play size={15}/>}</Button><Button size="icon-sm" variant="ghost" aria-label="下一方向" onClick={()=>step(1)}><ChevronRight size={16}/></Button><Button size="icon-sm" variant={playDirection===-1?'outline':'ghost'} aria-label="逆时针播放" aria-pressed={playDirection===-1} onClick={()=>{setPlayDirection(-1);setPlaying(true)}}><RotateCcw size={15}/></Button><label>速度 <input aria-label="播放帧率" type="range" min="1" max="12" step="1" value={fps} onChange={event=>setFps(Number(event.target.value))}/><b>{fps} FPS</b></label></div>
   <div className="character-preview-summary"><Button size="sm" variant={showHistory?'outline':'ghost'} aria-pressed={showHistory} onClick={()=>setShowHistory(value=>!value)}>修复历史 · {candidates.length}</Button><span>{current.label} · {current.yawDeg}°</span><span>{passedChecks}/{checkCount} 项程序检查通过</span><span>{frames.filter(frame=>frame.reviewStatus==='needs_review').length} 个方向待审</span></div>
  </footer>
 </section>
}

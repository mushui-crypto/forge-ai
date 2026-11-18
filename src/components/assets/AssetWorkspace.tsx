import {EmptyState} from '@/components/ui/empty-state'
import {DangerConfirmation, type DangerAction} from '@/components/ui/danger-confirmation'
import {useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {Box,Search,Trash2,X} from 'lucide-react'
import {useServiceAccess} from '@/app/providers/ServiceProvider'
import type {AppAccess} from '@/app/bootstrap/runtime'
import type {Asset,AssetSpecification,AssetVersion,ReviewRecord} from '@/infrastructure/repository/domain'
import {Button} from '@/components/ui/button'
import {Panel,PanelContent} from '@/components/ui/panel'
import {Select} from '@/components/ui/select'
import {StatusBadge} from '@/components/ui/status-badge'
import './asset.css'

type Detail={asset:Asset;specification:AssetSpecification;versions:AssetVersion[]}
const label=(n:number)=>`V1.${n-1}`
export function AssetWorkspace({projectId,projectName}:{projectId:string;projectName:string}){
 const runtime=useServiceAccess(),[access,setAccess]=useState<AppAccess|null>(null),[items,setItems]=useState<Asset[]>([]),[reviews,setReviews]=useState<ReviewRecord[]>([]),[detail,setDetail]=useState<Detail|null>(null),[selected,setSelected]=useState(''),[versionId,setVersionId]=useState(''),[url,setUrl]=useState(''),[metadata,setMetadata]=useState<{originalFileName:string|null;mediaType:string|null;sizeBytes:number;sha256:string}|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[trash,setTrash]=useState(false),[query,setQuery]=useState(''),[type,setType]=useState('all'),[tag,setTag]=useState('all'),[status,setStatus]=useState('all'),[sort,setSort]=useState('updated'),[name,setName]=useState(''),[description,setDescription]=useState(''),[tags,setTags]=useState(''),[usage,setUsage]=useState(''),[visualStyle,setVisualStyle]=useState('')
 const attempt=useRef<{payload:string;key:string}|null>(null),[sourceSnapshot,setSourceSnapshot]=useState<string|null>(null),[sourceObjectExists,setSourceObjectExists]=useState<boolean|null>(null)
 const [progress,setProgress]=useState('')
 const [danger,setDanger]=useState<DangerAction|null>(null)
 const trashToggle=useRef<HTMLButtonElement>(null)
 const load=useCallback(async()=>{setLoading(true);setError('');const connection=await runtime.connectExisting();if(!connection.ok){setError(connection.error.message);setLoading(false);return}const api=connection.value;setAccess(api);const assets:Asset[]=[],records:ReviewRecord[]=[];let cursor:string|undefined;do{const r=await api.asset.listPage({projectId,cursor});if(!r.ok){setError(r.error.message);setLoading(false);return}assets.push(...r.value.items);cursor=r.value.nextCursor??undefined}while(cursor);cursor=undefined;do{const r=await api.review.list({projectId,cursor});if(!r.ok){setError(r.error.message);setLoading(false);return}records.push(...r.value.items);cursor=r.value.nextCursor??undefined}while(cursor);setItems(assets);setReviews(records);setLoading(false)},[runtime,projectId])
 useEffect(()=>{let live=true;void (async()=>{if(live)await load()})();return()=>{live=false}},[load])
 useEffect(()=>{if(!access||!selected){setDetail(null);return}let live=true;setDetail(null);void access.asset.details({projectId,assetId:selected}).then(r=>{if(!live)return;if(!r.ok){setError(r.error.message);return}setDetail(r.value);setVersionId(r.value.asset.currentVersionId);setName(r.value.asset.name);setDescription(r.value.asset.description??'');setTags((r.value.asset.tags??[]).join(', '));setUsage(r.value.specification.usage);setVisualStyle(r.value.specification.visualStyle)});return()=>{live=false}},[access,selected,projectId])
 const version=detail?.versions.find(v=>v.id===versionId)
 useEffect(()=>{setSourceSnapshot(null);setSourceObjectExists(null);const source=version?.source??detail?.asset.source;if(!access||!source)return;let live=true;const taskId=source.taskId;if(taskId)void access.task.get({projectId,taskId}).then(r=>{if(live&&r.ok&&r.value.task.creationContextSnapshot.canvasSource)setSourceSnapshot(JSON.stringify(r.value.task.creationContextSnapshot.canvasSource,null,2))});if(source.canvasDocumentId&&source.canvasObjectId)void access.canvas.getDocument({projectId,documentId:source.canvasDocumentId}).then(r=>{if(live&&r.ok)setSourceObjectExists(r.value.objects.some(object=>object.id===source.canvasObjectId))});return()=>{live=false}},[access,detail,version,projectId])
 useEffect(()=>{setUrl('');setMetadata(null);if(!access||!version)return;let live=true,objectUrl='';void Promise.all([access.asset.getMaterial({projectId,ref:version.material}),access.asset.getMaterialMetadata({projectId,ref:version.material})]).then(([blob,meta])=>{if(!live)return;if(!blob.ok){setError(blob.error.message);return}if(!meta.ok){setError(meta.error.message);return}setMetadata(meta.value);if(blob.value.type.startsWith('image/')){objectUrl=URL.createObjectURL(blob.value);setUrl(objectUrl)}});return()=>{live=false;if(objectUrl)URL.revokeObjectURL(objectUrl)}},[access,version,projectId])
 const reviewStatus=useCallback((id:string)=>{const latest=reviews.filter(r=>r.targetAssetId===id).sort((a,b)=>b.createdAt.localeCompare(a.createdAt))[0];return !latest?'未提交审核':latest.status==='approved'?'已通过':latest.status==='rejected'?'已拒绝':'审核中'},[reviews])
 const filtered=useMemo(()=>items.filter(a=>Boolean(a.deletedAt)===trash&&a.name.toLowerCase().includes(query.toLowerCase())&&(type==='all'||a.type===type)&&(tag==='all'||(a.tags??[]).includes(tag))&&(status==='all'||reviewStatus(a.id)===status)).sort((a,b)=>(sort==='created'?b.createdAt.localeCompare(a.createdAt):b.updatedAt.localeCompare(a.updatedAt))),[items,trash,query,type,tag,status,sort,reviewStatus])
 const trashed=useMemo(()=>items.filter(a=>Boolean(a.deletedAt)),[items])
 const action=async(kind:'update_metadata'|'trash'|'restore_asset')=>{if(!access||!detail||busy)return;setBusy(true);setError('');const input={projectId,actorId:'local-user',expectedRevision:detail.asset.revision,assetId:detail.asset.id,action:kind,...(kind==='update_metadata'?{name,description,tags:tags.split(',').map(x=>x.trim()).filter(Boolean)}:{})},payload=JSON.stringify(input);if(attempt.current?.payload!==payload)attempt.current={payload,key:crypto.randomUUID()};const r=await access.asset.changeMetadata({...input,idempotencyKey:attempt.current.key});if(!r.ok)setError(r.error.message);else{attempt.current=null;setDetail({...detail,asset:r.value});await load();if(kind!=='update_metadata')setSelected('')}setBusy(false)}
 const saveSpecification=async()=>{if(!access||!detail||busy||usage===detail.specification.usage&&visualStyle===detail.specification.visualStyle)return;setBusy(true);setError('');const spec={...detail.specification,usage,visualStyle,revision:detail.specification.revision+1,updatedAt:new Date().toISOString()},input={projectId,actorId:'local-user',assetId:detail.asset.id,expectedRevision:detail.specification.revision,spec},payload=JSON.stringify(input);if(attempt.current?.payload!==payload)attempt.current={payload,key:crypto.randomUUID()};const r=await access.asset.updateSpecification({...input,idempotencyKey:attempt.current.key});if(!r.ok)setError(r.error.message);else{attempt.current=null;const loaded=await access.asset.details({projectId,assetId:detail.asset.id});if(loaded.ok)setDetail(loaded.value);await load()}setBusy(false)}
 const versionAction=async(kind:'select'|'restore')=>{if(!access||!detail||!version||busy)return;setBusy(true);const payload=JSON.stringify({kind,projectId,revision:detail.asset.revision,assetId:detail.asset.id,versionId:version.id});if(attempt.current?.payload!==payload)attempt.current={payload,key:crypto.randomUUID()};const base={projectId,actorId:'local-user',idempotencyKey:attempt.current.key,expectedRevision:detail.asset.revision,assetId:detail.asset.id,versionId:version.id};const r=kind==='select'?await access.asset.selectCurrent(base):await access.asset.restore({...base,source:{kind:'manual'},changeNote:`恢复 ${label(version.versionNumber)}`});if(!r.ok)setError(r.error.message);else{attempt.current=null;const d=await access.asset.details({projectId,assetId:detail.asset.id});if(d.ok){setDetail(d.value);setVersionId(d.value.asset.currentVersionId)}await load()}setBusy(false)}
 const confirmPurge=(targets:Asset[],opener:HTMLElement)=>{
  if(!access||busy||!targets.length)return
  let pending=targets
  let successes=0
  setDanger({
   title:targets.length===1?'永久删除资产？':'清空垃圾箱？',
   description:`将永久删除${targets.length===1?`「${targets[0].name}」`:` ${targets.length} 个资产`}及其历史版本。任务与审核历史保留，共享素材受到保护。此操作不可撤销。`,
   confirmLabel:targets.length===1?'永久删除':'清空垃圾箱',
   opener,
   run:async()=>{
    setBusy(true)
    setError('')
    const failures:string[]=[]
    const retryTargets:Asset[]=[]
    try{
     for(const asset of pending){
      setProgress(`已成功 ${successes}，正在处理 ${asset.name}`)
      try{
       const result=await access.asset.permanentDelete({projectId,actorId:'local-user',
        idempotencyKey:`purge:${asset.id}:${asset.revision}`,expectedRevision:asset.revision,assetId:asset.id})
       if(!result.ok){
        const {message,recoveryId}=result.error
        throw new Error(message+(recoveryId?`（恢复操作 ${recoveryId}）`:''))
       }
       successes++
       if(selected===asset.id)setSelected('')
      }catch(reason){
       retryTargets.push(asset)
       failures.push(`${asset.name}：${reason instanceof Error?reason.message:'操作失败'}`)
      }
     }
     pending=retryTargets
     setProgress(`完成：成功 ${successes}，失败 ${failures.length}`)
     await load()
     if(failures.length)throw new Error(failures.join('；'))
    }finally{
     setBusy(false)
    }
   },
  })
 }

 return (
  <section className="asset-workspace" aria-label="资产管理">
   <div className="page-heading asset-heading">
    <div><h1>资产库</h1><p>{projectName}</p></div>
    <div className="button-row">
     {trash&&trashed.length>0&&<Button className="ui-button" disabled={busy} onClick={event=>confirmPurge(trashed,event.currentTarget)}>清空垃圾箱（{trashed.length}）</Button>}
     <Button ref={trashToggle} className="ui-button" aria-pressed={trash} onClick={()=>{setTrash(!trash);setSelected('')}}>{trash?'返回资产库':'垃圾箱'}</Button>
    </div>
   </div>
   {progress&&<p className="asset-progress" role="status">{progress}</p>}
   {error&&<div role="alert" className="notice asset-error">{error}<Button className="ui-button" onClick={()=>void load()}>重新读取</Button></div>}
   {!loading&&<div className="toolbar asset-toolbar">
    <label className="asset-search"><Search size={16} aria-hidden="true"/><input type="search" aria-label="搜索资产" placeholder="搜索资产" value={query} onChange={event=>setQuery(event.target.value)}/></label>
    <Select label="类型" value={type} onValueChange={setType} options={[{value:'all',label:'全部类型'},...Array.from(new Set(items.map(asset=>asset.type))).map(value=>({value,label:value}))]}/>
    <Select label="标签" value={tag} onValueChange={setTag} options={[{value:'all',label:'全部标签'},...Array.from(new Set(items.flatMap(asset=>asset.tags??[]))).map(value=>({value,label:value}))]}/>
    <Select label="审核状态" value={status} onValueChange={setStatus} options={[{value:'all',label:'全部状态'},...['未提交审核','审核中','已通过','已拒绝'].map(value=>({value,label:value}))]}/>
    <Select label="排序方式" value={sort} onValueChange={setSort} options={[{value:'updated',label:'最近更新'},{value:'created',label:'最近创建'}]}/>
   </div>}
   {loading?<div className="asset-skeleton-list" role="status" aria-label="正在读取资产">{Array.from({length:5},(_,index)=><div className="asset-skeleton-row" key={index} aria-hidden="true"><span/><div><i/><i/></div></div>)}</div>:<div className={'asset-browser'+(detail?' with-detail':'')}>
    <Panel className="asset-results"><PanelContent>
     {filtered.length>0?<div className="asset-list" role="list">{filtered.map(asset=>{const review=reviewStatus(asset.id);const tone=review==='已通过'?'success':review==='已拒绝'?'danger':review==='审核中'?'approval':'neutral';return <article className={'asset-item'+(selected===asset.id?' selected':'')} key={asset.id} role="listitem">
      <button className="asset-item-main" aria-pressed={selected===asset.id} onClick={()=>setSelected(asset.id)}>
       <span className="asset-item-icon"><Box size={18}/></span>
       <span className="asset-item-copy"><strong>{asset.name}</strong><small>{asset.type} · 更新于 {new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit'}).format(new Date(asset.updatedAt))}</small></span>
       <StatusBadge label={review} tone={tone}/>
      </button>
      {asset.deletedAt&&trash&&<Button className="ui-button asset-purge" aria-label={'永久删除'+asset.name} disabled={busy} onClick={event=>confirmPurge([asset],event.currentTarget)}><Trash2 size={15}/><span>永久删除</span></Button>}
     </article>})}</div>:<EmptyState title={items.length===0&&!trash?'当前项目暂无资产':trash?'垃圾箱为空':'没有符合筛选条件的资产'}>{items.length>0&&(query||type!=='all'||tag!=='all'||status!=='all')&&<Button className="ui-button" onClick={()=>{setQuery('');setType('all');setTag('all');setStatus('all')}}>清除筛选</Button>}</EmptyState>}
    </PanelContent></Panel>
    {detail&&<Panel className="asset-detail" aria-label="资产详情">
     <div className="asset-detail-head"><div><h2>{detail.asset.name}</h2><span>{detail.asset.type} · {reviewStatus(detail.asset.id)}</span></div><Button className="icon-btn" aria-label="关闭资产详情" onClick={()=>setSelected('')}><X size={18}/></Button></div>
     <div className="asset-preview">{url?<img src={url} alt={detail.asset.name}/>:metadata&&metadata.mediaType&&!metadata.mediaType.startsWith('image/')?<Box size={30}/>:<span role="status">素材预览</span>}</div>
     <div className="asset-date-line"><span>创建 {new Date(detail.asset.createdAt).toLocaleDateString('zh-CN')}</span><span>更新 {new Date(detail.asset.updatedAt).toLocaleDateString('zh-CN')}</span></div>
     <div className="asset-editor"><h3>基本信息</h3>
      <label>名称<input value={name} onChange={event=>setName(event.target.value)}/></label>
      <label>描述<textarea value={description} onChange={event=>setDescription(event.target.value)}/></label>
      <label>标签<input value={tags} onChange={event=>setTags(event.target.value)}/></label>
      <div className="button-row">{!detail.asset.deletedAt&&<Button className="ui-button primary" disabled={busy} onClick={()=>void action('update_metadata')}>保存信息</Button>}<Button className="ui-button" disabled={busy} onClick={()=>void action(detail.asset.deletedAt?'restore_asset':'trash')}>{detail.asset.deletedAt?'恢复资产':'移入垃圾箱'}</Button>{detail.asset.deletedAt&&<Button className="ui-button" disabled={busy} onClick={event=>confirmPurge([detail.asset],event.currentTarget)}>永久删除</Button>}</div>
     </div>
     <div className="asset-editor"><h3>资产规范</h3>
      {detail.asset.deletedAt?<p>{detail.specification.usage||'未设置用途'} · {detail.specification.visualStyle||'未设置风格'}</p>:<><label>用途<input value={usage} onChange={event=>setUsage(event.target.value)}/></label><label>视觉风格<input value={visualStyle} onChange={event=>setVisualStyle(event.target.value)}/></label><Button className="ui-button" disabled={busy||usage===detail.specification.usage&&visualStyle===detail.specification.visualStyle} onClick={()=>void saveSpecification()}>保存规范</Button></>}
     </div>
     <div className="asset-editor"><h3>版本历史</h3><div className="version-list asset-version-list">{detail.versions.map(item=><button className={'version-card'+(item.id===versionId?' selected':'')} aria-pressed={item.id===versionId} key={item.id} onClick={()=>setVersionId(item.id)}><strong>{label(item.versionNumber)}{item.id===detail.asset.currentVersionId?' · 当前':''}</strong><small>{new Date(item.createdAt).toLocaleDateString('zh-CN')}</small><small>{item.changeNote}</small></button>)}</div></div>
     {version&&<details className="asset-technical"><summary>来源与文件信息</summary><p>文件：{metadata?.originalFileName??'文件名未知'} · {metadata?.mediaType??'类型未知'} · {metadata?.sizeBytes??'读取中'} bytes</p><p>SHA-256：{metadata?.sha256??'读取中'}</p><p>来源类型：{version.source.kind}</p><p>CanvasDocument：{version.source.canvasDocumentId??'—'} · CanvasObject：{version.source.canvasObjectId??'—'}{sourceObjectExists===false?'（来源对象已删除）':sourceObjectExists===true?'（当前对象存在）':''}</p><p>Task：{version.source.taskId??'—'} · TaskRun：{version.source.taskRunId??'—'} · WorkflowExecution：{version.source.workflowExecutionId??'—'}</p>{sourceSnapshot&&<pre>{sourceSnapshot}</pre>}{!detail.asset.deletedAt&&<div className="button-row"><Button className="ui-button" disabled={busy||version.id===detail.asset.currentVersionId} onClick={()=>void versionAction('select')}>设为当前版本</Button><Button className="ui-button" disabled={busy} onClick={()=>void versionAction('restore')}>恢复为新版本</Button></div>}</details>}
    </Panel>}
   </div>}
   {danger&&<DangerConfirmation action={danger} onClose={()=>setDanger(null)} fallbackFocus={()=>trashToggle.current}/>}
  </section>
 )
}

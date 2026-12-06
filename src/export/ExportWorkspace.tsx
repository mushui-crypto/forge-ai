import {formatWorkflowFileSize} from '@/presentation/workflow-file-size'
import { GenerationSpinner } from '@/components/ui/generation-spinner'
import {EmptyState} from '@/components/ui/empty-state'
import {useEffect,useRef,useState} from 'react'
import type {Asset,AssetVersion,ExportRecord,ExportFormat} from '@/infrastructure/repository/domain'
import {Button} from '@/components/ui/button'
import {Panel,PanelHeader,PanelContent} from '@/components/ui/panel'
import {Select} from '@/components/ui/select'
import {StatusBadge} from '@/components/ui/status-badge'
import './export.css'
const labels={prepared:'待生成',generating:'生成中',ready:'文件就绪',failed:'生成失败'}
export type ExportWorkspaceBackend = {
 load:()=>Promise<{assets:{asset:Asset;versions:AssetVersion[]}[];records:ExportRecord[];nextCursor?:string|null;warning?:string}>
 loadMoreAssets?:(cursor:string)=>Promise<{assets:{asset:Asset;versions:AssetVersion[]}[];nextCursor:string|null}>
 create:(format:ExportFormat,sources:{assetId:string;assetVersionId:string}[],key:string)=>Promise<ExportRecord>
 generate:(id:string)=>Promise<void>
 download:(record:ExportRecord)=>Promise<{bytes:Blob;fileName:string}>
}

export function ExportWorkspace({backend,projectName,embedded=false}:{backend:ExportWorkspaceBackend;projectName?:string;embedded?:boolean}){
 const [assets,setAssets]=useState<{asset:Asset;versions:AssetVersion[]}[]>([]),[assetCursor,setAssetCursor]=useState<string|null>(null),[loadingMoreAssets,setLoadingMoreAssets]=useState(false),[records,setRecords]=useState<ExportRecord[]>([]),[chosen,setChosen]=useState<Record<string,string>>({}),[format,setFormat]=useState<ExportFormat>('zip'),[selected,select]=useState(''),[revision,refresh]=useState(0),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
 const objectUrls=useRef(new Set<string>())
 useEffect(()=>()=>{for(const url of objectUrls.current)URL.revokeObjectURL(url);objectUrls.current.clear()},[])
 const inFlight=useRef(false),attempt=useRef<{payload:string;key:string}|null>(null)
 useEffect(()=>{
  let live=true
  setLoading(true);setError('')
  void backend.load().then(result=>{
   if(!live)return
   setAssets(result.assets)
   setAssetCursor(result.nextCursor??null)
   setRecords(result.records.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)))
   setError(result.warning??'')
  }).catch(cause=>{if(live)setError(String(cause))}).finally(()=>{if(live)setLoading(false)})
  return ()=>{live=false}
 },[backend,revision])
 async function loadMoreAssets(){
  if(!assetCursor||!backend.loadMoreAssets||loadingMoreAssets)return
  setLoadingMoreAssets(true);setError('')
  try{
   const page=await backend.loadMoreAssets(assetCursor)
   setAssets(current=>[...current,...page.assets]);setAssetCursor(page.nextCursor)
  }catch(cause){setError(String(cause))}finally{setLoadingMoreAssets(false)}
 }
 const current=records.find(r=>r.id===selected)??records[0],sources=Object.entries(chosen).map(([assetId,assetVersionId])=>({assetId,assetVersionId}))
 const unsupportedOriginal=embedded&&format==='original'&&sources.some(source=>{
  const version=assets.find(item=>item.asset.id===source.assetId)?.versions.find(item=>item.id===source.assetVersionId)
  return version?.material.mediaType!=='text/plain'||version.source.kind!=='workflow'
 })
 async function create(){
  if(inFlight.current)return
  inFlight.current=true;setBusy(true);setError('')
  let createdRecordId=''
  try{
   const payload=JSON.stringify({format,sources})
   if(attempt.current?.payload!==payload)attempt.current={payload,key:crypto.randomUUID()}
   const record=await backend.create(format,sources,attempt.current.key)
   createdRecordId=record.id
   select(record.id)
   await backend.generate(record.id)
   attempt.current=null
   setNotice('导出文件已生成并就绪，可点击下载。')
   refresh(n=>n+1)
  }catch(e){
   setError(String(e))
   if(createdRecordId)refresh(n=>n+1)
  }finally{inFlight.current=false;setBusy(false)}
 }
 async function generate(){if(!current||inFlight.current)return;inFlight.current=true;setBusy(true);setError('');try{await backend.generate(current.id);setNotice('文件已生成并校验。');refresh(n=>n+1)}catch(e){setError(String(e));refresh(n=>n+1)}finally{inFlight.current=false;setBusy(false)}}
 async function download(){if(!current)return;setBusy(true);setError('');let url:string|undefined;try{const file=await backend.download(current);url=URL.createObjectURL(file.bytes);objectUrls.current.add(url);const a=document.createElement('a');a.href=url;a.download=file.fileName;document.body.append(a);try{a.click()}finally{a.remove()}setNotice('已触发下载，保存结果由浏览器管理。如被浏览器拦截“下载多个文件”，请在地址栏右侧点击允许。')}catch(e){setError('下载未能触发：'+String(e))}finally{if(url){const pending=url;window.setTimeout(()=>{URL.revokeObjectURL(pending);objectUrls.current.delete(pending)},30000)}setBusy(false)}}
 return (
  <section className="export-workspace">
   <header className={embedded?"project-module-header":"page-title"}><div>{embedded?<h2>导出</h2>:<h1>导出</h1>}{!embedded&&projectName&&<p>{projectName}</p>}</div><Button className="ui-button" disabled={loading||busy} onClick={()=>refresh(n=>n+1)}>刷新</Button></header>
   {error&&<div role="alert" className="notice export-message">{error}</div>}
   {notice&&<div role="status" className="export-message export-success">{notice}</div>}
   {loading?<div className="export-skeleton" role="status" aria-label="正在读取导出数据"><div/><div/><div/></div>:<div className="export-layout" data-embedded={embedded||undefined}>
    <Panel className="export-source-panel"><PanelHeader><h2>选择资产版本</h2></PanelHeader><PanelContent>
     {assets.length?<div className="export-source-list">{assets.map(({asset,versions})=><div className="export-source-row" key={asset.id}>
      <label className="export-source-check"><input type="checkbox" checked={!!chosen[asset.id]} onChange={event=>setChosen(old=>{const next={...old};if(event.target.checked)next[asset.id]=asset.currentVersionId;else delete next[asset.id];return next})}/><span><strong>{asset.name}</strong><small>{asset.type}</small></span></label>
      <Select label={asset.name+'导出版本'} value={chosen[asset.id]??asset.currentVersionId} onValueChange={value=>setChosen(old=>({...old,[asset.id]:value}))} options={versions.map(item=>({value:item.id,label:'V1.'+(item.versionNumber-1)+(item.id===asset.currentVersionId?' · 当前':'')}))}/>
     </div>)}</div>:<EmptyState title="暂无可导出的资产"/>}
     {assetCursor&&backend.loadMoreAssets&&<Button className="ui-button" disabled={loadingMoreAssets} onClick={()=>void loadMoreAssets()}>{loadingMoreAssets?'正在加载…':'加载更多资产'}</Button>}
     {(!embedded||assets.length>0)&&<div className="export-options"><div><span>文件格式</span><Select label="文件格式" value={format} onValueChange={value=>setFormat(value==='original'?'original':'zip')} options={[{value:'zip',label:'ZIP + manifest'},{value:'original',label:'原素材文件'}]}/></div>
      {format==='original'&&sources.length>1&&<p className="export-format-error" role="status">原素材文件一次只能导出一个版本。</p>}
      {unsupportedOriginal&&<p className="export-format-error" role="status">原文件导出支持 Workflow 文本，请为其他素材选择 ZIP。</p>}
      <Button className="ui-button primary" disabled={busy||unsupportedOriginal||!sources.length||format==='original'&&sources.length!==1} onClick={()=>void create()}>{busy?'正在生成…':'创建并生成导出'}{sources.length>0&&<span className="export-selection-count">{sources.length}</span>}</Button>
     </div>}
    </PanelContent></Panel>
    <div className="export-history-stack">
    <Panel className="export-history-panel"><PanelHeader><h2>导出历史</h2></PanelHeader><PanelContent>
     {records.length?<div className="export-history-list">{records.map(record=>{const tone=record.status==='ready'?'success':record.status==='failed'?'danger':record.status==='generating'?'running':'neutral';return <button className="export-history-item" aria-pressed={record.id===current?.id} key={record.id} onClick={()=>select(record.id)}>
      <span className="export-history-copy"><strong>{record.format==='zip'?'素材包':'原文件'}</strong><small>{new Date(record.createdAt).toLocaleString()} · {record.sourceSnapshot.length} 个版本</small></span><StatusBadge status={record.status} label={labels[record.status]} tone={tone}/>
     </button>})}</div>:<EmptyState title="暂无导出记录"/>}
    </PanelContent></Panel>
    {current&&<Panel className="export-detail"><PanelHeader><h2>导出详情</h2><StatusBadge status={current.status} label={labels[current.status]} tone={current.status==='ready'?'success':current.status==='failed'?'danger':current.status==='generating'?'running':'neutral'}/></PanelHeader><PanelContent>
     <p className="export-id">{current.id}</p>
     <div className="export-detail-sources">{current.sourceSnapshot.map(snapshot=><div className="export-detail-source" key={snapshot.version.id}><strong>{snapshot.asset.name} · V1.{snapshot.version.versionNumber-1}</strong><small>{snapshot.material.originalFileName??'文件名未知'} · {snapshot.material.mediaType??'MIME 未知'} · {snapshot.material.sizeBytes} bytes</small></div>)}</div>
     {current.failure&&<p role="alert" className="export-format-error">{current.failure.message}</p>}
     {current.file&&<><p>{current.file.fileName} · {formatWorkflowFileSize(current.file.sizeBytes)}</p><details><summary>技术信息</summary><dl className="export-file-meta"><dt>文件类型</dt><dd>{current.file.mediaType}</dd><dt>文件校验值</dt><dd>{current.file.sha256}</dd></dl></details></>}
     {current.status==='ready'?<>
      <Button className="ui-button primary" disabled={busy} onClick={()=>void download()}>{busy?'正在准备…':'下载文件'}</Button>
      <p className="export-download-hint">提示：若浏览器拦截“下载多个文件”，请在地址栏右侧选择允许。</p>
     </>:<Button className="ui-button primary" disabled={busy||current.failure?.retryable===false} onClick={()=>void generate()}>{busy?<><GenerationSpinner size={14}/>正在生成…</>:current.status==='failed'?'重试生成':'生成文件'}</Button>}
    </PanelContent></Panel>}
    </div>
   </div>}
  </section>
 )
}

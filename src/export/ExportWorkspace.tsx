import {EmptyState} from '@/components/ui/empty-state'
import {useEffect,useMemo,useRef,useState} from 'react'
import {useServiceAccess} from '@/app/providers/ServiceProvider'
import type {Asset,AssetVersion,ExportRecord,ExportFormat} from '@/infrastructure/repository/domain'
import type {Result} from '@/infrastructure/result/result'
import {Button} from '@/components/ui/button'
import {Panel,PanelHeader,PanelContent} from '@/components/ui/panel'
import {Select} from '@/components/ui/select'
import {StatusBadge} from '@/components/ui/status-badge'
import './export.css'
const value=<T,>(r:Result<T>):T=>{if(!r.ok)throw Error([r.error.code,r.error.message,r.error.recoveryId].filter(Boolean).join(' · '));return r.value}
const labels={prepared:'待生成',generating:'生成中',ready:'文件就绪',failed:'生成失败'}
export type ExportWorkspaceBackend = {
 load:()=>Promise<{assets:{asset:Asset;versions:AssetVersion[]}[];records:ExportRecord[];warning?:string}>
 create:(format:ExportFormat,sources:{assetId:string;assetVersionId:string}[],key:string)=>Promise<ExportRecord>
 generate:(id:string)=>Promise<void>
 download:(record:ExportRecord)=>Promise<{bytes:Blob;fileName:string}>
}

export default function LocalExportWorkspace(props:{projectId:string;projectName?:string}){
 const runtime=useServiceAccess(),{projectId}=props
 const backend=useMemo<ExportWorkspaceBackend>(()=>{
 const access=()=>runtime.connectExisting().then(value)
 return {
  load:async()=>{
   const a=await access()
   let cursor:string|undefined;const recoveryErrors:string[]=[];do{const page=value(await a.recovery.pending({scope:{kind:'project',projectId},cursor}));for(const op of page.items){if(op.service!=='ExportService'||!['create','generate'].includes(op.operationName))continue;const r=await a.recovery.recover({scope:{kind:'project',projectId},operationId:op.id,actorId:'local-user',idempotencyKey:'export-recover:'+op.id});if(!r.ok)recoveryErrors.push(r.error.message)}cursor=page.nextCursor??undefined}while(cursor);const items=value(await a.asset.list(projectId)),details=await Promise.all(items.map(item=>a.asset.details({projectId,assetId:item.id})));const history:ExportRecord[]=[];cursor=undefined;do{const exportPage:{items:ExportRecord[];nextCursor:string|null}=value(await a.exports.list({projectId,cursor}));history.push(...exportPage.items);cursor=exportPage.nextCursor??undefined}while(cursor);
   return {assets:details.map(value),records:history,warning:recoveryErrors.join('\n')}
  },
  create:async(format,sources,idempotencyKey)=>{
   const result=value(await (await access()).exports.create({projectId,actorId:'local-user',idempotencyKey,format,sources}))
   if(result.state!=='committed')throw Error('导出请求待恢复，请刷新。')
   return result.value
  },
  generate:async id=>{
   const result=value(await (await access()).exports.generate({projectId,actorId:'local-user',idempotencyKey:id+':generate',exportId:id,expectedRevision:1}))
   if(result.state!=='committed')throw Error('文件生成待恢复。')
  },
  download:async record=>{
   const file=value(await (await access()).exports.getFile({projectId,exportId:record.id}))
   return {bytes:file.bytes,fileName:file.metadata.fileName}
  },
 }
 },[runtime,projectId])
 return <ExportWorkspace {...props} backend={backend}/>
}

export function ExportWorkspace({backend,projectName,embedded=false}:{backend:ExportWorkspaceBackend;projectName?:string;embedded?:boolean}){
 const [assets,setAssets]=useState<{asset:Asset;versions:AssetVersion[]}[]>([]),[records,setRecords]=useState<ExportRecord[]>([]),[chosen,setChosen]=useState<Record<string,string>>({}),[format,setFormat]=useState<ExportFormat>('zip'),[selected,select]=useState(''),[revision,refresh]=useState(0),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
 const objectUrls=useRef(new Set<string>())
 useEffect(()=>()=>{for(const url of objectUrls.current)URL.revokeObjectURL(url);objectUrls.current.clear()},[])
 const inFlight=useRef(false),attempt=useRef<{payload:string;key:string}|null>(null)
 useEffect(()=>{
  let live=true
  setLoading(true);setError('')
  void backend.load().then(result=>{
   if(!live)return
   setAssets(result.assets)
   setRecords(result.records.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)))
   setError(result.warning??'')
  }).catch(cause=>{if(live)setError(String(cause))}).finally(()=>{if(live)setLoading(false)})
  return ()=>{live=false}
 },[backend,revision])
 const current=records.find(r=>r.id===selected)??records[0],sources=Object.entries(chosen).map(([assetId,assetVersionId])=>({assetId,assetVersionId}))
 const unsupportedOriginal=embedded&&format==='original'&&sources.some(source=>{
  const version=assets.find(item=>item.asset.id===source.assetId)?.versions.find(item=>item.id===source.assetVersionId)
  return version?.material.mediaType!=='text/plain'||version.source.kind!=='workflow'
 })
 async function create(){if(inFlight.current)return;inFlight.current=true;setBusy(true);setError('');try{const payload=JSON.stringify({format,sources});if(attempt.current?.payload!==payload)attempt.current={payload,key:crypto.randomUUID()};const record=await backend.create(format,sources,attempt.current.key);select(record.id);setNotice('导出范围已固定，可生成文件。');refresh(n=>n+1)}catch(e){setError(String(e))}finally{inFlight.current=false;setBusy(false)}}
 async function generate(){if(!current||inFlight.current)return;inFlight.current=true;setBusy(true);setError('');try{await backend.generate(current.id);setNotice('文件已生成并校验。');refresh(n=>n+1)}catch(e){setError(String(e));refresh(n=>n+1)}finally{inFlight.current=false;setBusy(false)}}
 async function download(){if(!current)return;setBusy(true);setError('');let url:string|undefined;try{const file=await backend.download(current);url=URL.createObjectURL(file.bytes);objectUrls.current.add(url);const a=document.createElement('a');a.href=url;a.download=file.fileName;document.body.append(a);try{a.click()}finally{a.remove()}setNotice('已触发下载，保存结果由浏览器管理。')}catch(e){setError('下载未能触发：'+String(e))}finally{if(url){const pending=url;window.setTimeout(()=>{URL.revokeObjectURL(pending);objectUrls.current.delete(pending)},30000)}setBusy(false)}}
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
     {(!embedded||assets.length>0)&&<div className="export-options"><div><span>文件格式</span><Select label="文件格式" value={format} onValueChange={value=>setFormat(value==='original'?'original':'zip')} options={[{value:'zip',label:'ZIP + manifest'},{value:'original',label:'原素材文件'}]}/></div>
      {format==='original'&&sources.length>1&&<p className="export-format-error" role="status">原素材文件一次只能导出一个版本。</p>}
      {unsupportedOriginal&&<p className="export-format-error" role="status">原文件导出支持 Workflow 文本，请为其他素材选择 ZIP。</p>}
      <Button className="ui-button primary" disabled={busy||unsupportedOriginal||!sources.length||format==='original'&&sources.length!==1} onClick={()=>void create()}>{busy?'正在处理…':'创建导出请求'}{sources.length>0&&<span className="export-selection-count">{sources.length}</span>}</Button>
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
     {current.file&&<dl className="export-file-meta"><dt>文件</dt><dd>{current.file.fileName}</dd><dt>MIME</dt><dd>{current.file.mediaType}</dd><dt>大小</dt><dd>{current.file.sizeBytes} bytes</dd><dt>SHA-256</dt><dd>{current.file.sha256}</dd></dl>}
     {current.status==='ready'?<Button className="ui-button primary" disabled={busy} onClick={()=>void download()}>{busy?'正在准备…':'下载文件'}</Button>:<Button className="ui-button primary" disabled={busy||current.failure?.retryable===false} onClick={()=>void generate()}>{busy?'正在生成…':current.status==='failed'?'重试生成':'生成文件'}</Button>}
    </PanelContent></Panel>}
    </div>
   </div>}
  </section>
 )
}

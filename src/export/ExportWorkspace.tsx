import {useEffect,useRef,useState} from 'react'
import {Box} from 'lucide-react'
import {useServiceAccess} from '@/app/providers/ServiceProvider'
import type {AppAccess} from '@/app/bootstrap/runtime'
import type {Asset,AssetVersion,ExportRecord,ExportFormat} from '@/infrastructure/repository/domain'
import type {Result} from '@/infrastructure/result/result'
import {Button} from '@/components/ui/button'
import {Panel,PanelHeader,PanelContent} from '@/components/ui/panel'
import {Select} from '@/components/ui/select'
import {StatusBadge} from '@/components/ui/status-badge'
import './export.css'
const value=<T,>(r:Result<T>):T=>{if(!r.ok)throw Error([r.error.code,r.error.message,r.error.recoveryId].filter(Boolean).join(' · '));return r.value}
const labels={prepared:'待生成',generating:'生成中',ready:'文件就绪',failed:'生成失败'}
export default function ExportWorkspace({projectId,projectName}:{projectId:string;projectName?:string}){
 const runtime=useServiceAccess(),[access,setAccess]=useState<AppAccess|null>(null),[assets,setAssets]=useState<{asset:Asset;versions:AssetVersion[]}[]>([]),[records,setRecords]=useState<ExportRecord[]>([]),[chosen,setChosen]=useState<Record<string,string>>({}),[format,setFormat]=useState<ExportFormat>('zip'),[selected,select]=useState(''),[revision,refresh]=useState(0),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
 const objectUrls=useRef(new Set<string>())
 useEffect(()=>()=>{for(const url of objectUrls.current)URL.revokeObjectURL(url);objectUrls.current.clear()},[])
 const inFlight=useRef(false),attempt=useRef<{payload:string;key:string}|null>(null)
 useEffect(()=>{let live=true;setLoading(true);setError('');void(async()=>{const a=value(await runtime.connectExisting());let cursor:string|undefined;const recoveryErrors:string[]=[];do{const page=value(await a.recovery.pending({scope:{kind:'project',projectId},cursor}));for(const op of page.items){if(op.service!=='ExportService'||!['create','generate'].includes(op.operationName))continue;const r=await a.recovery.recover({scope:{kind:'project',projectId},operationId:op.id,actorId:'local-user',idempotencyKey:'export-recover:'+op.id});if(!r.ok)recoveryErrors.push(r.error.message)}cursor=page.nextCursor??undefined}while(cursor);const items=value(await a.asset.list(projectId)),details=await Promise.all(items.map(item=>a.asset.details({projectId,assetId:item.id})));const history:ExportRecord[]=[];cursor=undefined;do{const exportPage:{items:ExportRecord[];nextCursor:string|null}=value(await a.exports.list({projectId,cursor}));history.push(...exportPage.items);cursor=exportPage.nextCursor??undefined}while(cursor);if(live){setAccess(a);setAssets(details.map(value));setRecords(history.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)));setError(recoveryErrors.join('\n'))}})().catch(e=>{if(live)setError(String(e))}).finally(()=>{if(live)setLoading(false)});return()=>{live=false}},[runtime,projectId,revision])
 const current=records.find(r=>r.id===selected)??records[0],sources=Object.entries(chosen).map(([assetId,assetVersionId])=>({assetId,assetVersionId}))
 async function create(){if(!access||inFlight.current)return;inFlight.current=true;setBusy(true);setError('');try{const payload=JSON.stringify({format,sources});if(attempt.current?.payload!==payload)attempt.current={payload,key:crypto.randomUUID()};const result=value(await access.exports.create({projectId,actorId:'local-user',idempotencyKey:attempt.current.key,format,sources}));if(result.state!=='committed')throw Error('导出请求待恢复，请刷新。');select(result.value.id);setNotice('导出范围已固定，可生成文件。');refresh(n=>n+1)}catch(e){setError(String(e))}finally{inFlight.current=false;setBusy(false)}}
 async function generate(){if(!access||!current||inFlight.current)return;inFlight.current=true;setBusy(true);setError('');try{const result=value(await access.exports.generate({projectId,actorId:'local-user',idempotencyKey:current.id+':generate',exportId:current.id,expectedRevision:1}));if(result.state!=='committed')throw Error('文件生成待恢复。');setNotice('文件已生成并校验。');refresh(n=>n+1)}catch(e){setError(String(e));refresh(n=>n+1)}finally{inFlight.current=false;setBusy(false)}}
 async function download(){if(!access||!current)return;setBusy(true);setError('');let url:string|undefined;try{const file=value(await access.exports.getFile({projectId,exportId:current.id}));url=URL.createObjectURL(file.bytes);objectUrls.current.add(url);const a=document.createElement('a');a.href=url;a.download=file.metadata.fileName;document.body.append(a);try{a.click()}finally{a.remove()}setNotice('已触发下载，保存结果由浏览器管理。')}catch(e){setError('下载未能触发：'+String(e))}finally{if(url){const pending=url;window.setTimeout(()=>{URL.revokeObjectURL(pending);objectUrls.current.delete(pending)},30000)}setBusy(false)}}
 return (
  <section className="export-workspace">
   <header className="page-title"><div><h1>导出</h1>{projectName&&<p>{projectName}</p>}</div><Button className="ui-button" disabled={loading||busy} onClick={()=>refresh(n=>n+1)}>刷新</Button></header>
   {error&&<div role="alert" className="notice export-message">{error}</div>}
   {notice&&<div role="status" className="export-message export-success">{notice}</div>}
   {loading?<div className="export-skeleton" role="status" aria-label="正在读取导出数据"><div/><div/><div/></div>:<div className="export-layout">
    <Panel className="export-source-panel"><PanelHeader><h2>选择资产版本</h2></PanelHeader><PanelContent>
     {assets.length?<div className="export-source-list">{assets.map(({asset,versions})=><div className="export-source-row" key={asset.id}>
      <label className="export-source-check"><input type="checkbox" checked={!!chosen[asset.id]} onChange={event=>setChosen(old=>{const next={...old};if(event.target.checked)next[asset.id]=asset.currentVersionId;else delete next[asset.id];return next})}/><span><strong>{asset.name}</strong><small>{asset.type}</small></span></label>
      <Select label={asset.name+'导出版本'} value={chosen[asset.id]??asset.currentVersionId} onValueChange={value=>setChosen(old=>({...old,[asset.id]:value}))} options={versions.map(item=>({value:item.id,label:'V1.'+(item.versionNumber-1)+(item.id===asset.currentVersionId?' · 当前':'')}))}/>
     </div>)}</div>:<div className="export-empty"><Box size={22}/><strong>当前项目暂无可导出的资产</strong></div>}
     <div className="export-options"><div><span>文件格式</span><Select label="文件格式" value={format} onValueChange={value=>setFormat(value==='original'?'original':'zip')} options={[{value:'zip',label:'ZIP + manifest'},{value:'original',label:'原素材文件'}]}/></div>
      {format==='original'&&sources.length>1&&<p className="export-format-error" role="status">原素材文件一次只能导出一个版本。</p>}
      <Button className="ui-button primary" disabled={busy||!sources.length||format==='original'&&sources.length!==1} onClick={()=>void create()}>{busy?'正在处理…':'创建导出请求'}{sources.length>0&&<span className="export-selection-count">{sources.length}</span>}</Button>
     </div>
    </PanelContent></Panel>
    <Panel className="export-history-panel"><PanelHeader><h2>导出历史</h2></PanelHeader><PanelContent>
     {records.length?<div className="export-history-list">{records.map(record=>{const tone=record.status==='ready'?'success':record.status==='failed'?'danger':record.status==='generating'?'running':'neutral';return <button className="export-history-item" aria-pressed={record.id===current?.id} key={record.id} onClick={()=>select(record.id)}>
      <span className="export-history-copy"><strong>{record.format==='zip'?'素材包':'原文件'}</strong><small>{new Date(record.createdAt).toLocaleString()} · {record.sourceSnapshot.length} 个版本</small></span><StatusBadge status={record.status} label={labels[record.status]} tone={tone}/>
     </button>})}</div>:<div className="export-empty"><StatusBadge label="暂无导出记录" tone="neutral"/></div>}
    </PanelContent></Panel>
    {current&&<Panel className="export-detail"><PanelHeader><h2>导出详情</h2><StatusBadge status={current.status} label={labels[current.status]} tone={current.status==='ready'?'success':current.status==='failed'?'danger':current.status==='generating'?'running':'neutral'}/></PanelHeader><PanelContent>
     <p className="export-id">{current.id}</p>
     <div className="export-detail-sources">{current.sourceSnapshot.map(snapshot=><div className="export-detail-source" key={snapshot.version.id}><strong>{snapshot.asset.name} · V1.{snapshot.version.versionNumber-1}</strong><small>{snapshot.material.originalFileName??'文件名未知'} · {snapshot.material.mediaType??'MIME 未知'} · {snapshot.material.sizeBytes} bytes</small></div>)}</div>
     {current.failure&&<p role="alert" className="export-format-error">{current.failure.message}</p>}
     {current.file&&<dl className="export-file-meta"><dt>文件</dt><dd>{current.file.fileName}</dd><dt>MIME</dt><dd>{current.file.mediaType}</dd><dt>大小</dt><dd>{current.file.sizeBytes} bytes</dd><dt>SHA-256</dt><dd>{current.file.sha256}</dd></dl>}
     {current.status==='ready'?<Button className="ui-button primary" disabled={busy} onClick={()=>void download()}>{busy?'正在准备…':'下载文件'}</Button>:<Button className="ui-button primary" disabled={busy||current.failure?.retryable===false} onClick={()=>void generate()}>{busy?'正在生成…':current.status==='failed'?'重试生成':'生成文件'}</Button>}
    </PanelContent></Panel>}
   </div>}
  </section>
 )
}

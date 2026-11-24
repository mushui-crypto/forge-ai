import { GenerationSpinner } from '@/components/ui/generation-spinner'
import {EmptyState} from '@/components/ui/empty-state'
import { useEffect, useRef, useState } from 'react'
import { Download } from 'lucide-react'
import { apiClient } from '@/api/client'
import { Button } from '@/components/ui/button'

type TextVersion = {id:string;versionNumber:number;material:{mediaType:string;mock:boolean};source:{kind:string}}
type AssetPage={items:{id:string;name:string;type:string;deletedAt?:string|null}[];nextCursor:string|null}
export type TextExportRecord = {id:string;status:string;sourceSnapshot:{asset:{name:string};version:TextVersion}[];file:{fileName:string;sizeBytes:number}|null;failure:{message:string}|null}
type Props = {path:string;canExport:boolean;records:TextExportRecord[];onSaved:()=>Promise<void>}
const statuses:Record<string,string>={prepared:'待生成',generating:'生成中',ready:'可下载',failed:'失败'}

export function TextExportPanel({path,canExport,records,onSaved}:Props){
  const [assets,setAssets]=useState<{id:string;name:string}[]>([]),[assetNextCursor,setAssetNextCursor]=useState<string|null>(null),[loadingMoreAssets,setLoadingMoreAssets]=useState(false),[assetId,setAssetId]=useState(''),[versions,setVersions]=useState<TextVersion[]>([]),[versionId,setVersionId]=useState('')
  const [busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState('')
  const active=useRef(new AbortController()),intent=useRef<{source:string;key:string;exportId?:string}|null>(null)
  useEffect(()=>{
    const controller=new AbortController();active.current=controller
    setAssets([]);setAssetNextCursor(null);setLoading(true)
    void apiClient.get<AssetPage>(`${path}/assets?limit=50` as `/api/v1/${string}`,controller.signal)
      .then(value=>{if(!controller.signal.aborted){setAssets(value.items.filter(asset=>asset.type==='text'&&!asset.deletedAt));setAssetNextCursor(value.nextCursor)}})
      .catch(reason=>{if(!controller.signal.aborted)setError(reason instanceof Error?reason.message:'无法读取 Text 资产。')})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false)})
    return()=>controller.abort()
  },[path])
  const loadMoreAssets=async()=>{
    if(!assetNextCursor||loadingMoreAssets)return
    setLoadingMoreAssets(true)
    try{
      const page=await apiClient.get<AssetPage>(`${path}/assets?limit=50&cursor=${encodeURIComponent(assetNextCursor)}` as `/api/v1/${string}`)
      if(!active.current.signal.aborted){setAssets(current=>[...current,...page.items.filter(asset=>asset.type==='text'&&!asset.deletedAt)]);setAssetNextCursor(page.nextCursor)}
    }catch(reason){if(!active.current.signal.aborted)setError(reason instanceof Error?reason.message:'无法继续读取 Text 资产。')}
    finally{if(!active.current.signal.aborted)setLoadingMoreAssets(false)}
  }
  useEffect(()=>{
    const controller=new AbortController();setVersions([]);setVersionId('')
    if(assetId)void apiClient.get<{versions:TextVersion[]}>(`${path}/assets/${encodeURIComponent(assetId)}` as `/api/v1/${string}`,controller.signal)
      .then(value=>{if(!controller.signal.aborted)setVersions(value.versions.filter(version=>version.material.mediaType==='text/plain'&&version.source.kind==='workflow'))})
      .catch(reason=>{if(!controller.signal.aborted)setError(reason instanceof Error?reason.message:'无法读取版本。')})
    return()=>controller.abort()
  },[path,assetId])
  const run=async(action:()=>Promise<void>)=>{
    if(busy)return
    setBusy(true);setError('');setNotice('')
    try{await action()}catch(reason){if(!active.current.signal.aborted)setError(reason instanceof Error?reason.message:'导出失败，请重试。')}
    finally{if(!active.current.signal.aborted)setBusy(false)}
  }
  const generate=async(exportId:string)=>{
    const result=await apiClient.post<{record:TextExportRecord}>(`${path}/exports/${encodeURIComponent(exportId)}/generate` as `/api/v1/${string}`,{})
    if(active.current.signal.aborted)return
    await onSaved()
    if(result.record.status!=='ready')throw Error(result.record.failure?.message??'导出尚未就绪，请重试。')
    setNotice('导出已就绪，可下载 .txt 文件。')
  }
  const create=()=>run(async()=>{
    const source=JSON.stringify({assetId,assetVersionId:versionId})
    if(intent.current?.source!==source)intent.current={source,key:crypto.randomUUID()}
    const pending=intent.current!
    if(!pending.exportId){
      const record=await apiClient.post<TextExportRecord>(`${path}/exports` as `/api/v1/${string}`,{format:'original',sources:[{assetId,assetVersionId:versionId}]},pending.key)
      pending.exportId=record.id
    }
    if(!active.current.signal.aborted)await generate(pending.exportId)
  })
  const download=(record:TextExportRecord)=>run(async()=>{
    const file=await apiClient.download(`${path}/exports/${encodeURIComponent(record.id)}/download` as `/api/v1/${string}`,active.current.signal)
    if(active.current.signal.aborted)return
    const url=URL.createObjectURL(file.blob),anchor=document.createElement('a')
    anchor.href=url;anchor.download=file.fileName;document.body.append(anchor);anchor.click();anchor.remove()
    setTimeout(()=>URL.revokeObjectURL(url),1000)
    setNotice(`${file.simulation?'Simulation · ':''}已下载 ${file.fileName}`)
  })
  const selected=versions.find(version=>version.id===versionId)
  const visible=records.filter(record=>record.sourceSnapshot?.length===1&&record.sourceSnapshot[0].version.material.mediaType==='text/plain')
  return <section className="server-card server-text-export" aria-label="Text Export">
    <header className="project-module-header"><h2>导出</h2></header>
    {canExport&&<form onSubmit={event=>{event.preventDefault();void create()}}>
      <label>Text 资产<select aria-label="Text 资产" value={assetId} disabled={busy||loading} onChange={event=>{setAssetId(event.target.value);intent.current=null;setError('')}}><option value="">{loading?'正在读取…':'选择资产'}</option>{assets.map(asset=><option key={asset.id} value={asset.id}>{asset.name}</option>)}</select></label>
      {assetNextCursor&&<Button type="button" variant="outline" className="ui-button" disabled={loadingMoreAssets} onClick={()=>void loadMoreAssets()}>{loadingMoreAssets?'正在加载…':'加载更多 Text 资产'}</Button>}
      <label>固定版本<select aria-label="固定版本" value={versionId} disabled={busy||!assetId} onChange={event=>{setVersionId(event.target.value);intent.current=null;setError('')}}><option value="">选择版本</option>{versions.map(version=><option key={version.id} value={version.id}>v{version.versionNumber}{version.material.mock?' · Simulation':''}</option>)}</select></label>
      <Button className="ui-button primary" disabled={busy||!selected}>{busy?'处理中…':'导出 .txt'}</Button>
    </form>}
    {selected?.material.mock&&<p className="server-text-simulation">Simulation · 模拟来源</p>}
    {!loading&&!assets.length&&canExport&&!error&&<EmptyState compact title="暂无可导出的文本资产"/>}
    {!canExport&&<p>当前角色仅可查看导出记录。</p>}
    {error&&<p className="server-error" role="alert">{error}</p>}
    <p role="status" aria-live="polite">{notice}</p>
    {!loading&&!error&&!visible.length&&(!canExport||!!assets.length)&&<EmptyState title="暂无导出记录"/>}
    <div className="server-text-export-results">{visible.map(record=>{const source=record.sourceSnapshot[0];return <article key={record.id} className="server-text-export-result"><div><strong>{record.file?.fileName??source.asset.name}</strong><p>v{source.version.versionNumber} · {record.status==='generating'?<span className="generation-status-inline"><GenerationSpinner size={12}/>生成中</span>:statuses[record.status]??record.status}{source.version.material.mock?' · Simulation':''}{record.file?` · ${record.file.sizeBytes} B`:''}</p>{record.failure&&<p>{record.failure.message}</p>}</div>{canExport&&(record.status==='ready'?<Button className="ui-button" disabled={busy} aria-label={`下载 ${record.file?.fileName??source.asset.name}`} onClick={()=>void download(record)}><Download size={14}/>下载 .txt</Button>:record.status==='prepared'&&<Button className="ui-button" disabled={busy} onClick={()=>void run(()=>generate(record.id))}>生成 .txt</Button>)}</article>})}</div>
  </section>
}

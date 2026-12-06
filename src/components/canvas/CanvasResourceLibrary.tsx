import {EmptyState} from '@/components/ui/empty-state'
import { useEffect, useRef, useState } from 'react'
import { Check, ImagePlus, Layers3, Search, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { type CanvasResource } from '@/app/service-access/canvas-resources'
import { useMaterialResource } from '@/app/service-access/material-preview'

function ResourceThumbnail({item,projectId}:{item:CanvasResource;projectId?:string}){
 const container=useRef<HTMLSpanElement>(null)
 const [visible,setVisible]=useState(false)
 const materialId=item.materialId??item.ref?.id
 const preview=useMaterialResource(projectId,materialId,'thumbnail',visible&&Boolean(projectId&&materialId))
 useEffect(()=>{
  if(!projectId||!container.current)return
  const observer=new IntersectionObserver(entries=>{
   if(!entries.some(entry=>entry.isIntersecting))return
   observer.disconnect()
   setVisible(true)
  })
  observer.observe(container.current)
  return ()=>observer.disconnect()
 },[projectId,item.versionId])
 return <span ref={container} className="canvas-resource-preview">{preview.imageFailed?<button type="button" data-image-retry aria-label="重新加载图片" onClick={event=>{event.stopPropagation();preview.retry()}}>重试</button>:preview.url?<img src={preview.url} alt="" draggable={false} loading="lazy" decoding="async" onError={preview.reportImageError} onLoad={preview.reportImageLoad}/>:<Layers3 size={24}/>}</span>
}

export function CanvasResourceLibrary({projectId,items,selected,query,onQuery,onToggle,onAdd,onClose,onDragStart,onDragEnd,loading,error,disabled,onDelete,hasMore,loadingMore,onLoadMore}:{
 projectId?:string;items:CanvasResource[];selected:string[];query:string;onQuery:(value:string)=>void;onToggle:(id:string)=>void;onAdd:()=>void;onClose:()=>void
 onDragStart:(event:React.DragEvent,id:string)=>void;onDragEnd:()=>void;loading:boolean;error:string;disabled:boolean;onDelete?:(id:string)=>void
 hasMore?:boolean;loadingMore?:boolean;onLoadMore?:()=>void
}){
 const visible=items.filter(item=>item.assetName.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
 return <aside id="canvas-resources" className="canvas-layers canvas-resources" aria-label="画布资源库">
  <header className="canvas-layers-head"><ImagePlus size={16}/><strong>项目资源</strong><button className="canvas-icon canvas-panel-close" onClick={onClose} aria-label="关闭资源库"><X size={15}/></button></header>
  <label className="canvas-resource-search"><Search size={14}/><input aria-label="搜索项目资源" placeholder="搜索资源" value={query} onChange={event=>onQuery(event.target.value)}/></label>
  <div className="canvas-layers-list canvas-resource-list">
   {loading&&<p className="canvas-layers-empty" role="status">正在读取资源…</p>}
   {error&&<p className="canvas-layers-empty" role="alert">{error}</p>}
   {!loading&&!error&&!hasMore&&!visible.length&&<EmptyState compact title={query.trim()?'没有匹配的资源':'暂无可用资源'}/>}
   {visible.map(item=>{
    const checked=selected.includes(item.assetId)
    return <div className={`canvas-resource-card${checked?' is-selected':''}`} key={item.assetId} data-canvas-resource-id={item.assetId}><button type="button" className={`canvas-resource-item${checked?' active':''}`} aria-pressed={checked}
     title={item.assetName} aria-disabled={disabled} draggable={!disabled}
     onClick={()=>{if(!disabled)onToggle(item.assetId)}} onDragStart={event=>onDragStart(event,item.assetId)} onDragEnd={onDragEnd}>
     <span className="canvas-resource-preview" aria-hidden="true"/>
     <span className="canvas-resource-name">{item.assetName}</span>
     {checked&&<Check className="canvas-resource-check" size={15} aria-hidden="true"/>}
    </button>
    <ResourceThumbnail key={item.versionId} item={item} projectId={projectId}/>
    {onDelete&&<Button variant="ghost" className="canvas-icon canvas-resource-delete danger-trigger" type="button" disabled={disabled}
     aria-label={`移入垃圾箱 ${item.assetName}`} title="移入垃圾箱" onClick={()=>onDelete(item.assetId)}><Trash2 size={14}/></Button>}
    </div>
   })}
  </div>
  <footer className="canvas-resource-footer">
   {hasMore&&<Button variant="outline" className="ui-button canvas-wide" onClick={onLoadMore} disabled={loadingMore}>{loadingMore?'正在加载…':'加载更多资源'}</Button>}
   <Button className="ui-button primary canvas-wide" onClick={onAdd} disabled={disabled||!selected.length}>添加到画布{selected.length>0&&` · ${selected.length}`}</Button>
  </footer>
 </aside>
}

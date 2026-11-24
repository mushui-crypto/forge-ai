import { GameEngineStarter } from './GameEngineStarter'
import {EmptyState} from '@/components/ui/empty-state'
import { useEffect, useState, type ReactNode } from 'react'
import { ArrowRight, Box, Boxes, Clock, Workflow } from 'lucide-react'
import { apiClient } from '@/api/client'
import { Button } from '@/components/ui/button'
import type { Asset, CanvasDocument } from '@/infrastructure/repository/domain'
import { classifyProjectAsset, projectAssetCategories } from '@/presentation/project-asset-categories'

type Definition = {id:string;name:string;createdAt:string;revision:number}
type Destination = 'canvas'|'assets'|'workflows'
type DashboardData = {
  canvases?: CanvasDocument[]
  assets?: Asset[]
  assetCount?:number
  assetTypeCounts?:Record<string,number>
  definitions?: Definition[]
}

const dateFormat = new Intl.DateTimeFormat('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})

function UpdatedAt({value}:{value:string}) {
  const date=new Date(value)
  return Number.isFinite(date.getTime())?<time dateTime={value}>{dateFormat.format(date)}</time>:<>—</>
}

export function ProjectDashboard({projectId, updatedAt, information, screenshots, onNavigate}:{
  projectId:string
  updatedAt:string
  information:ReactNode
  screenshots:ReactNode
  onNavigate:(destination:Destination,id?:string)=>void
}) {
  const [data,setData]=useState<DashboardData|null>(null)
  useEffect(()=>{
    const controller=new AbortController()
    const path=`/api/v1/projects/${encodeURIComponent(projectId)}` as const
    const get=<T,>(resource:string)=>apiClient.get<T>(`${path}/${resource}`,controller.signal)
    const read=async()=>{
      const [canvases, assetSummary, definitions]=await Promise.allSettled([
        get<{canvases:CanvasDocument[]}>('canvases'),
        get<{items:Asset[];count:number;typeCounts:Record<string,number>}>('assets/summary'),
        get<{definitions:Definition[]}>('workflows/definitions'),
      ])
      if(controller.signal.aborted)return
      setData({
        canvases:canvases.status==='fulfilled'?canvases.value.canvases:undefined,
        assets:assetSummary.status==='fulfilled'?assetSummary.value.items:undefined,
        assetCount:assetSummary.status==='fulfilled'?assetSummary.value.count:undefined,
        assetTypeCounts:assetSummary.status==='fulfilled'?assetSummary.value.typeCounts:undefined,
        definitions:definitions.status==='fulfilled'?definitions.value.definitions:undefined,
      })
    }
    void read()
    return ()=>controller.abort()
  },[projectId])

  const recentAssets=[...(data?.assets??[])].sort((a,b)=>Date.parse(b.updatedAt)-Date.parse(a.updatedAt))
  const edits=[
    ...(data?.canvases??[]).map(item=>({id:item.id,name:'项目画布',date:item.updatedAt,type:'canvas' as const,label:'画布'})),
    ...recentAssets.map(item=>({id:item.id,name:item.name,date:item.updatedAt,type:'assets' as const,label:'资产'})),
  ].sort((a,b)=>Date.parse(b.date)-Date.parse(a.date)).slice(0,4)
  const stats=[
    {label:'打开画布',icon:Boxes,count:undefined,type:'canvas' as const},
    {label:'资产',icon:Box,count:data?.assetCount,type:'assets' as const},
    {label:'工作流',icon:Workflow,count:data?.definitions?.length,type:'workflows' as const},
  ]
  return <div className="project-dashboard">
    <div className="project-dashboard-main">
      {information}
      <section className="server-card">
        <h2>最近编辑</h2>
        {edits.length?<ul>{edits.map(item=><li key={item.id}>
          <button type="button" className="project-dashboard-row" onClick={()=>onNavigate(item.type,item.id)}>
            <span><span className="project-dashboard-edit-name">{item.name}</span><small>{item.label}</small></span><small><UpdatedAt value={item.date}/></small>
          </button>
        </li>)}</ul>:(!data?<p>正在读取…</p>:data.canvases&&data.assets?<EmptyState compact title="暂无编辑记录"/>:<p>暂无法读取编辑记录</p>)}
      </section>
      <section className="server-card">
        <header><h2>资产概览</h2><Button variant="outline" className="ui-button" onClick={()=>onNavigate('assets')}>查看资产<ArrowRight size={14}/></Button></header>
        {data?.assets&&<div className="project-dashboard-categories">{projectAssetCategories.filter(([id])=>id!=='all').map(([id,label])=>
          <div key={id}><span>{label}</span><strong>{data?.assetTypeCounts?.[id]??recentAssets.filter(asset=>classifyProjectAsset(asset)===id).length}</strong></div>
        )}</div>}
        {recentAssets.length?<ul aria-label="最近更新的资产">{recentAssets.slice(0,4).map(asset=><li key={asset.id}>
          <button type="button" className="project-dashboard-row" onClick={()=>onNavigate('assets',asset.id)}>
            <strong>{asset.name}</strong><small><UpdatedAt value={asset.updatedAt}/></small>
          </button>
        </li>)}</ul>:(!data?<p>正在读取…</p>:data.assets?<EmptyState compact title="暂无项目资产"/>:<p>暂无法读取项目资产</p>)}
      </section>
    </div>
    <div className="project-dashboard-side">
      <GameEngineStarter projectId={projectId}/>
      <div className="project-dashboard-stats" role="group" aria-label="项目快捷入口">
        {stats.map(({label,icon:Icon,count,type})=><button key={type} type="button" onClick={()=>onNavigate(type)}>
          <Icon size={18} aria-hidden="true"/><span>{label}</span>{type!=='canvas'&&<strong>{count??'—'}</strong>}
        </button>)}
        <div><Clock size={18} aria-hidden="true"/><span>项目资料更新</span><UpdatedAt value={updatedAt}/></div>
      </div>
      {screenshots}
    </div>
  </div>
}

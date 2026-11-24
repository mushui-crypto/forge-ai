import { ProjectTextPreview } from './ProjectTextPreview'
import {EmptyState} from '@/components/ui/empty-state'
import { useEffect, useState } from 'react'
import { ArrowRight, Box, Boxes, Clock, Workflow } from 'lucide-react'
import { apiClient } from '@/api/client'
import { Button } from '@/components/ui/button'
import type { Asset, CanvasDocument, ProjectContext, Task, TaskRun } from '@/infrastructure/repository/domain'
import { classifyProjectAsset, projectAssetCategories } from '@/presentation/project-asset-categories'

type Definition = {id:string;name:string;createdAt:string;revision:number}
type Execution = {id:string;workflowId:string;status:string;createdAt:string}
type Destination = 'canvas'|'assets'|'workflows'|'agent'
type DashboardData = {
  canvases?: CanvasDocument[]
  assets?: Asset[]
  assetCount?:number
  assetTypeCounts?:Record<string,number>
  definitions?: Definition[]
  tasks?: (Task & {runStatus?:string})[]
  executions?: Execution[]
}

const statuses: Record<string,string> = {
  pending:'排队中', queued:'排队中', accepted:'已受理', running:'运行中', planning:'规划中',
  paused:'已暂停', succeeded:'已完成', failed:'失败', cancelled:'已取消',
  partial_failed:'部分失败', partially_succeeded:'部分完成', awaiting_approval:'等待确认',
}
const dateFormat = new Intl.DateTimeFormat('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})

function UpdatedAt({value}:{value:string}) {
  const date=new Date(value)
  return Number.isFinite(date.getTime())?<time dateTime={value}>{dateFormat.format(date)}</time>:<>—</>
}

export function ProjectDashboard({projectId, updatedAt, context, onNavigate, onEdit}:{
  projectId:string
  updatedAt:string
  context?:Pick<ProjectContext,'description'|'visualStyle'|'constraints'>|null
  onNavigate:(destination:Destination,id?:string)=>void
  onEdit?:()=>void
}) {
  const [data,setData]=useState<DashboardData|null>(null)
  useEffect(()=>{
    const controller=new AbortController()
    const path=`/api/v1/projects/${encodeURIComponent(projectId)}` as const
    const get=<T,>(resource:string)=>apiClient.get<T>(`${path}/${resource}`,controller.signal)
    const read=async()=>{
      const [canvases, assetSummary, definitions, tasks, executions]=await Promise.allSettled([
        get<{canvases:CanvasDocument[]}>('canvases'),
        get<{items:Asset[];count:number;typeCounts:Record<string,number>}>('assets/summary'),
        get<{definitions:Definition[]}>('workflows/definitions'),
        get<{tasks:Task[]}>('tasks'),
        get<{items:Execution[]}>('workflows/executions?limit=6'),
      ])
      if(controller.signal.aborted)return
      const recentTasks=tasks.status==='fulfilled'?tasks.value.tasks
        .filter(task=>task.initiator!=='workflow')
        .sort((a,b)=>Date.parse(b.updatedAt)-Date.parse(a.updatedAt)).slice(0,4):undefined
      const withStatus=await Promise.all(recentTasks?.map(async task=>{
        if(!task.latestRunId)return task
        try{
          const result=await get<TaskRun>(`runs/${encodeURIComponent(task.latestRunId)}`)
          return {...task,runStatus:result.status}
        }catch{return task}
      })??[])
      if(controller.signal.aborted)return
      setData({
        canvases:canvases.status==='fulfilled'?canvases.value.canvases:undefined,
        assets:assetSummary.status==='fulfilled'?assetSummary.value.items:undefined,
        assetCount:assetSummary.status==='fulfilled'?assetSummary.value.count:undefined,
        assetTypeCounts:assetSummary.status==='fulfilled'?assetSummary.value.typeCounts:undefined,
        definitions:definitions.status==='fulfilled'?definitions.value.definitions:undefined,
        tasks:recentTasks?withStatus:undefined,
        executions:executions.status==='fulfilled'?executions.value.items:undefined,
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
  const runs=[
    ...(data?.tasks??[]).map(task=>({id:task.id,name:task.intent||'Agent 任务',status:task.runStatus,date:task.updatedAt,type:'agent' as const,label:'Agent 任务'})),
    ...(data?.executions??[]).map(run=>({id:run.id,name:data?.definitions?.find(item=>item.id===run.workflowId)?.name||'Workflow 运行',status:run.status,date:run.createdAt,type:'workflows' as const,label:'Workflow'})),
  ].sort((a,b)=>Date.parse(b.date)-Date.parse(a.date)).slice(0,4)

  const stats=[
    {label:'打开画布',icon:Boxes,count:undefined,type:'canvas' as const},
    {label:'资产',icon:Box,count:data?.assetCount,type:'assets' as const},
    {label:'工作流',icon:Workflow,count:data?.definitions?.length,type:'workflows' as const},
  ]
  return <>
    <div className="project-dashboard-stats" aria-label="项目统计">
      {stats.map(({label,icon:Icon,count,type})=><button key={type} type="button" onClick={()=>onNavigate(type)}>
        <Icon size={18} aria-hidden="true"/><span>{label}</span>{type!=='canvas'&&<strong>{count??'—'}</strong>}
      </button>)}
      <div><Clock size={18} aria-hidden="true"/><span>项目资料更新</span><strong><UpdatedAt value={updatedAt}/></strong></div>
    </div>
    <div className="project-dashboard">
      <section className="server-card">
        <h2>最近编辑</h2>
        {edits.length?<ul>{edits.map(item=><li key={item.id}>
          <button type="button" className="project-dashboard-row" onClick={()=>onNavigate(item.type,item.id)}>
            <span><strong>{item.name}</strong><small>{item.label}</small></span><small><UpdatedAt value={item.date}/></small>
          </button>
        </li>)}</ul>:(!data?<p>正在读取…</p>:data.canvases&&data.assets?<EmptyState compact title="暂无编辑记录"/>:<p>暂无法读取编辑记录</p>)}
      </section>
      <section className="server-card">
        <h2>任务与工作流</h2>
        {runs.length?<ul>{runs.map(item=><li key={item.id}>
          <button type="button" className="project-dashboard-row" onClick={()=>onNavigate(item.type,item.id)}>
            <span><strong>{item.name}</strong><small>{item.label}</small></span>
            <span className="project-dashboard-status" data-status={item.status}>{item.status?statuses[item.status]??item.status:'暂无运行状态'}</span>
          </button>
        </li>)}</ul>:(!data?<p>正在读取…</p>:data.tasks&&data.executions?<EmptyState compact title="暂无任务或运行记录"/>:<p>暂无法读取任务或运行记录</p>)}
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
      <section className="server-card">
        <header><h2>项目上下文</h2>{onEdit&&<Button variant="outline" className="ui-button" onClick={onEdit}>编辑</Button>}</header>
        {context?<dl>
          <div><dt>项目描述</dt><dd><ProjectTextPreview text={context.description} label="项目描述" /></dd></div>
          <div><dt>视觉风格</dt><dd><ProjectTextPreview text={context.visualStyle} label="视觉风格" /></dd></div>
          <div><dt>创作约束</dt><dd><ProjectTextPreview text={context.constraints.join('\n')} label="创作约束" /></dd></div>
        </dl>:<p>暂无项目上下文</p>}
      </section>
    </div>
  </>
}

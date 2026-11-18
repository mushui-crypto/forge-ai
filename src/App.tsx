import {EmptyState} from '@/components/ui/empty-state'
import homeAgentsSelectedIcon from '@/assets/home-agents-selected.svg'
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowDownToLine, ArrowRight, Box, CheckCircle2, ClipboardCheck, FolderKanban, Grid2X2, Image as ImageIcon, Layers3, LayoutDashboard, Menu, Plus, Search, Shield, Sparkles, Workflow, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/select'
import { Panel, PanelHeader } from '@/components/ui/panel'
const ReviewWorkspace = lazy(() => import('@/review/ReviewWorkspace'))
const AssetWorkspace = lazy(() => import('@/components/assets/AssetWorkspace').then(module => ({ default: module.AssetWorkspace })))
const CanvasWorkspace = lazy(() => import('@/components/canvas/CanvasWorkspace').then(module => ({ default: module.CanvasWorkspace })))
const Community = lazy(() => import('@/community/Community'))
const WorkflowServiceWorkspace = lazy(() => import('@/phase04/WorkflowServiceWorkspace').then(module => ({ default: module.WorkflowServiceWorkspace })))
import { AgentWorkspace, FormalTaskContextPanel, FormalTaskList } from '@/agent/AgentWorkspace'
const ExportWorkspace = lazy(() => import('@/export/ExportWorkspace'))
const MembershipWorkspace = lazy(() => import('@/membership/MembershipWorkspace'))
import { useFormalAgentTasks } from '@/agent/useFormalAgentTasks'
import {useProjects,type ProjectView} from '@/app/providers/ProjectProvider'
import {loadLegacyAssetData,saveLegacyAssetData,type LegacyAssetData} from '@/assets/legacy-ui-store'

type Page = 'community' | 'dashboard' | 'projects' | 'context' | 'creative' | 'canvas' | 'assets' | 'detail' | 'workflow' | 'review' | 'export' | 'members'
type Status = '制作中' | '待审核' | '需修改' | '已通过'
type Version = { number: number; status: Status; source: string; note?: string; checked?: boolean; image?: string }
type Asset = { id: string; project: string; name: string; type: string; versions: Version[] }
type Project = ProjectView
function FormalAgentPanel({project,selectedId,onSelect,onWorkflow,onCanvas,initialPrompt}:{project:Project;selectedId:string;onSelect:(id:string)=>void;onWorkflow:()=>void;onCanvas:()=>void;initialPrompt?:string}){
 const tasks=useFormalAgentTasks(project.id)
 return <AgentWorkspace project={project} records={tasks.records} selectedId={selectedId} busy={tasks.busy} error={tasks.error} recovery={tasks.recovery} initialPrompt={initialPrompt} onSelect={onSelect} onCreate={(intent,mode)=>tasks.submit({intent,runtimeMode:mode})} onExecute={tasks.execute} onCancel={tasks.cancel} onControl={tasks.control} onRefresh={tasks.refresh} onWorkflow={onWorkflow} onCanvas={onCanvas}/>
}
function ProjectlessModuleState({name,onCreateProject}:{name:string;onCreateProject:()=>void}){
 return <section aria-labelledby="module-empty-title"><h1 id="module-empty-title">{name}</h1><EmptyState title="暂无项目"><Button className="ui-button primary" onClick={onCreateProject}><Plus size={16}/>创建项目</Button></EmptyState></section>
}
const initialAssets: LegacyAssetData = {assets: [
  {id:'guard',project:'ashfall',name:'流浪守卫',type:'角色',versions:[{number:1,status:'制作中',source:'首个版本'},{number:2,status:'需修改',source:'修改装备'},{number:3,status:'待审核',source:'创作任务 #003'}]},
  {id:'gate',project:'ashfall',name:'遗迹石门',type:'场景',versions:[{number:2,status:'需修改',source:'创作任务 #002'}]},
  {id:'spear',project:'ashfall',name:'守卫长枪',type:'道具',versions:[{number:1,status:'制作中',source:'创作任务 #001'}]},
  {id:'bronze',project:'ashfall',name:'青铜材质',type:'材质',versions:[{number:1,status:'已通过',source:'创作任务 #001'}]},
  {id:'tower',project:'ashfall',name:'荒原瞭望塔',type:'场景',versions:[{number:2,status:'待审核',source:'创作任务 #002'}]},
  {id:'nomad',project:'ashfall',name:'游牧者',type:'角色',versions:[{number:1,status:'制作中',source:'创作任务 #001'}]},
  {id:'pack',project:'ashfall',name:'旅行背包',type:'道具',versions:[{number:2,status:'已通过',source:'创作任务 #002'}]},
  {id:'rock',project:'ashfall',name:'岩石材质',type:'材质',versions:[{number:1,status:'制作中',source:'创作任务 #001'}]},
  {id:'mech-01',project:'mech',name:'边境机甲',type:'角色',versions:[{number:1,status:'制作中',source:'创作任务 #001'}]},
  {id:'forest-01',project:'forest',name:'森林旅人',type:'角色',versions:[{number:1,status:'制作中',source:'创作任务 #001'}]},
 ], exports: []}
const navGroups: {label:string; items:{id:Page; label:string; icon:typeof Box}[]}[] = [
 {label:'',items:[{id:'dashboard',label:'Game Director',icon:LayoutDashboard}]},
 {label:'AGENTS',items:[{id:'creative',label:'Agent 任务',icon:Sparkles}]},
 {label:'TOOLS',items:[{id:'canvas',label:'画布',icon:Grid2X2},{id:'workflow',label:'Workflow',icon:Workflow},{id:'review',label:'审核',icon:ClipboardCheck},{id:'members',label:'成员管理',icon:Shield}]},
 {label:'ASSETS',items:[{id:'projects',label:'项目',icon:FolderKanban},{id:'assets',label:'资产库',icon:Box},{id:'export',label:'导出',icon:ArrowDownToLine}]},
 {label:'INSPIRE',items:[{id:'community',label:'创作者社区',icon:Layers3}]},
]
const homeTools: {label:string;icon:typeof Box;page:Page}[] = [
 {label:'画布',icon:Grid2X2,page:'canvas'},
 {label:'资产库',icon:Box,page:'assets'},
 {label:'Workflow',icon:Workflow,page:'workflow'},
 {label:'审核',icon:ClipboardCheck,page:'review'},
 {label:'导出',icon:ArrowDownToLine,page:'export'},
 {label:'创作者社区',icon:Layers3,page:'community'},
]
const pageTitles: Record<Page,string> = {community:'创作者社区',dashboard:'Dashboard',projects:'Projects',context:'Project Context',creative:'Creative Workspace',canvas:'Canvas',assets:'Asset Library',detail:'资产详情',workflow:'Workflow Studio',review:'Asset Review',export:'Export Center',members:'成员管理'}
const imageAssets: Record<string, string> = Object.fromEntries(['ashfall','mech','forest','guard','gate','spear','bronze','tower','nomad','pack','rock','mech-01','forest-01','mech-material','forest-material'].map(id => [id, `/assets/concept/${id}.png`]))
const latest = (a:Asset) => a.versions[a.versions.length-1]
const ver = (n:number) => `v${String(n).padStart(2,'0')}`
function StatusBadge({status}:{status:Status}) { return <span className={`badge status-${status}`}>{status}</span> }
const emptyProject:Project={id:'',name:'',genre:'',description:'',style:'',cover:null,referenceImages:[],assetCount:0,specs:{},revision:0,constraints:[]}
function App() {
 const [page,setPage]=useState<Page>(() => { const p=location.hash.slice(1) as Page; return Object.keys(pageTitles).includes(p) ? p : 'dashboard' })

 const projectState=useProjects()
 const [legacyLoaded]=useState(()=>['projects','context','canvas','assets','detail','review','export','creative','workflow'].includes(page)?{value:initialAssets,error:'',raw:null}:loadLegacyAssetData(initialAssets))
 const [legacyData,setData]=useState<LegacyAssetData>(legacyLoaded.value)
 const [legacyReady,setLegacyReady]=useState(!['projects','context','canvas','assets','detail','review','export','creative','workflow'].includes(page))
 const legacyRead=useRef(!['projects','context','canvas','assets','detail','review','export','creative','workflow'].includes(page))
 const legacyRaw=useRef(legacyLoaded.raw),legacySaved=useRef(JSON.stringify(legacyLoaded.value))
 const [dataError,setDataError]=useState(legacyLoaded.error)
 const data={...legacyData,projects:projectState.projects}
 const [projectBusy,setProjectBusy]=useState(false),[projectFormError,setProjectFormError]=useState('')
 const projectInFlight=useRef(false),projectAttempt=useRef<{payload:string;key:string}|null>(null)
 const [selectedTaskId,setSelectedTaskId]=useState('')
 const [homeMode,setHomeMode]=useState<'agents'|'tools'>('agents')
 const [homePrompt,setHomePrompt]=useState('')
 const projectId=projectState.currentId
 const [sidebar,setSidebar]=useState(false)
 const [dialog,setDialog]=useState<'project'|'asset'|'context'|'spec'|null>(null)
 const dialogRef=useRef<HTMLDivElement>(null)
 const [toast,setToast]=useState('')
 const [search,setSearch]=useState(''); const [,setProjectFilter]=useState('全部')
 const [specs,setSpecs]=useState<Record<string,string>>({});
 const [name,setName]=useState(''); const [genre,setGenre]=useState('暗黑奇幻'); const [description,setDescription]=useState(''); const [style,setStyle]=useState(''); const [assetType,setAssetType]=useState('角色')
 const [,setSelected]=useState<string[]>([])
 const selectedProject=data.projects.find(p=>p.id===projectId) || data.projects[0]
 const hasProject=Boolean(selectedProject)
 const project=selectedProject || emptyProject
 // Every module is independently navigable. Project association is checked by
 // project-scoped operations, not by the page router.
 const renderPage=page
 const projectAssets=data.assets.filter(a=>a.project===project.id)
 const projectSpecs=project.specs || {'角色':'轮廓清晰，磨损材质','场景':'模块化遗迹，克制的细节','道具':'与角色和场景风格一致'}
 useEffect(()=>{if(legacyRead.current||['projects','context','canvas','assets','detail','review','export','creative','workflow'].includes(page))return;const loaded=loadLegacyAssetData(initialAssets);legacyRead.current=true;legacyRaw.current=loaded.raw;legacySaved.current=JSON.stringify(loaded.value);setData(loaded.value);setDataError(loaded.error);setLegacyReady(true)},[page])
 useEffect(()=>{if(!legacyReady||dataError||['canvas','assets','detail','review','export','creative','workflow'].includes(page))return;const serialized=JSON.stringify(legacyData);if(serialized===legacySaved.current)return;try{legacyRaw.current=saveLegacyAssetData(legacyData,legacyRaw.current);legacySaved.current=serialized}catch{setDataError('旧资产数据无法保存，请检查存储或重新读取。')}},[legacyData,dataError,legacyReady,page])
 useEffect(()=>{const onHash=()=>{const p=location.hash.slice(1) as Page;if(Object.keys(pageTitles).includes(p)) setPage(p)};window.addEventListener('hashchange',onHash);return()=>window.removeEventListener('hashchange',onHash)},[])
 useEffect(()=>{if(renderPage!==page){setPage(renderPage);location.hash=renderPage}},[renderPage,page])
 useEffect(()=>{if(!toast)return;const t=window.setTimeout(()=>setToast(''),3000);return()=>window.clearTimeout(t)},[toast])
 useEffect(()=>{if(!dialog)return;const previous=document.activeElement instanceof HTMLElement?document.activeElement:null;const modal=dialogRef.current;const controls=()=>Array.from(modal?.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')||[]);(modal?.querySelector<HTMLElement>('input:not([disabled]),textarea:not([disabled])')||controls()[0])?.focus();const key=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();setDialog(null)}else if(event.key==='Tab'){const items=controls();if(!items.length){event.preventDefault();return}const first=items[0],last=items[items.length-1];if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus()}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus()}}};document.addEventListener('keydown',key);return()=>{document.removeEventListener('keydown',key);previous?.focus()}},[dialog])
 const go=(p:Page)=>{if(page==='creative'&&p!=='creative')setHomePrompt('');setPage(p);location.hash=p;setSidebar(false);window.scrollTo(0,0)}
 const startGamePrototype=()=>{const intent=homePrompt.trim();if(!intent)return;if(!hasProject){setToast('请先创建或选择一个项目，再生成游戏原型。');return}try{sessionStorage.setItem('forge.canvas.prototype-prompt',intent)}catch{setToast('浏览器暂时无法保存创作需求，请重试。');return}setHomePrompt('');go('canvas')}
 const chooseProject=(id:string)=>{projectState.select(id);setSelected([])}
 const openAsset=(a:Asset,p:Page='detail')=>{if(a.project!==project.id)chooseProject(a.project);go(p)}
 const projectCommandKey=(payload:unknown)=>{const json=JSON.stringify(payload);if(projectAttempt.current?.payload!==json)projectAttempt.current={payload:json,key:`project-command:${crypto.randomUUID()}`};return projectAttempt.current.key}
 const createProject=async()=>{if(projectInFlight.current||!name.trim()||!description.trim())return;if(!globalThis.crypto?.randomUUID){setProjectFormError('浏览器无法创建安全的请求标识，请使用安全连接。');return}projectInFlight.current=true;setProjectBusy(true);setProjectFormError('');const input={name,description,style,genre};const result=await projectState.create({...input,key:projectCommandKey(input)});projectInFlight.current=false;setProjectBusy(false);if(!result.ok){setProjectFormError(result.error.message);return}projectAttempt.current=null;setDialog(null);setName('');go('context')}
 const saveProject=async(nextSpecs:Record<string,string>=project.specs)=>{if(projectInFlight.current||!name.trim()||!description.trim())return;if(!globalThis.crypto?.randomUUID){setProjectFormError('浏览器无法创建安全的请求标识，请使用安全连接。');return}projectInFlight.current=true;setProjectBusy(true);setProjectFormError('');const input={id:project.id,expectedRevision:project.revision,name,description,style,genre,specs:nextSpecs,constraints:project.constraints};const result=await projectState.update({...input,key:projectCommandKey(input)});projectInFlight.current=false;setProjectBusy(false);if(!result.ok){setProjectFormError(result.error.code==='REVISION_CONFLICT'?'项目已在其他页面修改，请重新读取后重试。':result.error.message);return}projectAttempt.current=null;setDialog(null);setToast('项目已保存')}
 const createAsset=()=>{if(!name.trim())return;const id=`asset-${Date.now()}`;setData(d=>({...d,assets:[...d.assets,{id,project:project.id,name:name.trim(),type:assetType,versions:[{number:1,status:'制作中',source:'手动创建'}]}]}));setDialog(null);setName('');go('detail')}
 const projectTabs: {label:string;page:Page}[]=[{label:'Overview',page:'dashboard'},{label:'Context',page:'context'},{label:'Canvas',page:'canvas'},{label:'Assets',page:'assets'},{label:'Workflows',page:'workflow'},{label:'Reviews',page:'review'},{label:'Exports',page:'export'}]
 const panel=(title:string,children:ReactNode,extra?:ReactNode,cls='')=><Panel className={cls}><PanelHeader><h2>{title}</h2>{extra}</PanelHeader>{children}</Panel>
 const art=(a:Asset,large=false,version=latest(a).number)=>{const src=a.versions.find(v=>v.number===version)?.image||imageAssets[a.id];return <div className={`asset-art art-${a.type} ${large?'art-large':''} ${src?'has-concept':''}`}>{src?<img className="concept-image" src={src} alt="" loading="lazy"/>:<><div className="art-grid"/><div className="art-orbit"/><span className="art-symbol">{a.type==='角色'?<Layers3/>:a.type==='场景'?<ImageIcon/>:a.type==='道具'?<Box/>:<Grid2X2/>}</span></>}<span className="art-index">{a.type.toUpperCase()} / {ver(version)}</span></div>}
 const projectArt=(p:Project)=><div className={`project-cover cover-${p.cover?'ash':'forest'} ${p.cover?'has-concept':''}`}>{p.cover?<img className="concept-image" src={p.cover} alt="" loading="lazy"/>:<span>{p.name.slice(0,1)}</span>}</div>
 const assetCard=(a:Asset)=><button className="asset-card" key={a.id} onClick={()=>openAsset(a)}>{art(a)}<div className="asset-card-info"><div><strong>{a.name}</strong><small>{a.type} / {ver(latest(a).number)}</small></div><StatusBadge status={latest(a).status}/></div></button>
 const title=(name:string,action?:ReactNode,sub?:ReactNode)=><div className="page-heading"><div><h1>{name}</h1>{sub&&<div className="heading-sub">{sub}</div>}</div>{action}</div>
 const button=(label:string,onClick:()=>void,primary=false,icon?:ReactNode)=><Button className={`ui-button ${primary?'primary':''}`} onClick={onClick}>{icon}{label}</Button>
 const setProjectDialog=()=>{setName('');setGenre('暗黑奇幻');setDescription('');setStyle('');setProjectFormError('');projectAttempt.current=null;setDialog('project')}
 if(renderPage==='canvas') return <Suspense fallback={<div className="panel panel-body" role="status">正在载入画布…</div>}><CanvasWorkspace key={project.id} project={project} onNavigate={next=>{if(next==='assets')setProjectFilter(project.id);go(next)}}/></Suspense>
 return <div className="app-shell">
  <aside className={`sidebar ${sidebar?'open':''}`}><div className="brand-row"><button className="brand" onClick={()=>go('dashboard')} aria-label="FORGE AI 首页"><img src="/assets/forge-mark.svg" alt=""/><img src="/assets/forge-wordmark.svg" alt="FORGE AI"/></button><button className="icon-btn mobile-only" onClick={()=>setSidebar(false)} aria-label="关闭导航"><X size={18}/></button></div>
   <nav className="nav-list home-nav" aria-label="主导航">{navGroups.map(group=><div className="nav-group" key={group.label||'home'}>{group.label&&<h2>{group.label}</h2>}{group.items.map(({id,label,icon:Icon})=><button key={id} className={`nav-item ${(renderPage===id||(renderPage==='context'&&hasProject&&id==='projects')||(renderPage==='detail'&&id==='assets'))?'active':''}`} onClick={()=>{if(id==='assets')setProjectFilter('全部');go(id)}}><Icon size={17}/><span>{label}</span></button>)}</div>)}</nav>
   <div className="sidebar-bottom"><div className="user-avatar">F</div><div><strong>FORGE AI</strong><small>个人工作空间</small></div><button className="mode-switch" onClick={()=>{location.href='/?mode=server'}} aria-label="切换到 Server Mode">云端</button></div>
  </aside>{sidebar&&<button className="scrim" onClick={()=>setSidebar(false)} aria-label="关闭导航"/>}
  <main className="main-area"><button className="icon-btn mobile-only mobile-nav-trigger" onClick={()=>setSidebar(true)} aria-label="打开导航"><Menu size={20}/></button>
  <div className={['assets','export','community'].includes(renderPage)?'page-content workspace-full-width':'page-content'}>
  {!hasProject&&['context','creative','assets','detail','workflow','review','export'].includes(renderPage)&&<ProjectlessModuleState name={pageTitles[renderPage]} onCreateProject={setProjectDialog}/>}
  {projectState.preferenceError&&<div className="notice" role="status">{projectState.preferenceError}</div>}
  {projectState.status==='error'&&hasProject&&<div className="notice" role="alert">{projectState.error}</div>}
  {dataError&&!['projects','context','review'].includes(renderPage)&&<div className="notice" role="alert">{dataError}</div>}
  {renderPage==='community'&&<Suspense fallback={<div className="panel panel-body" role="status">正在载入创作者社区…</div>}><Community projects={data.projects} assets={data.assets}/></Suspense>}
  {renderPage==='members'&&<Suspense fallback={<div className="panel panel-body" role="status">Loading members…</div>}><MembershipWorkspace/></Suspense>}
  {renderPage==='dashboard'&&<div className="home-dashboard">
   <section className="home-hero" aria-labelledby="home-title">
    <div className="home-hero-content">
     <h1 id="home-title">今天，想创造什么？</h1>
     <div className="home-mode-switch" role="tablist" aria-label="创作模式" onKeyDown={event=>{if(event.key!=='ArrowLeft'&&event.key!=='ArrowRight')return;const current=(event.target as HTMLElement).closest<HTMLButtonElement>('[role="tab"]');if(!current)return;event.preventDefault();const tabs=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));const index=tabs.indexOf(current);const next=tabs[(index+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length];next.focus();next.click()}}>
      <button id="home-agents-tab" aria-controls="home-mode-panel" role="tab" tabIndex={homeMode==='agents'?0:-1} aria-selected={homeMode==='agents'} onClick={()=>setHomeMode('agents')}>{homeMode==='agents'?<img src={homeAgentsSelectedIcon} alt=""/>:<Sparkles size={16} aria-hidden="true"/>}Agents</button>
      <button id="home-tools-tab" aria-controls="home-mode-panel" role="tab" tabIndex={homeMode==='tools'?0:-1} aria-selected={homeMode==='tools'} onClick={()=>setHomeMode('tools')}><Grid2X2 size={16} aria-hidden="true"/>Tools</button>
     </div>
     {homeMode==='agents'?<div key="agents" className="home-composer">
      <div id="home-mode-panel" role="tabpanel" aria-labelledby="home-agents-tab" tabIndex={0} className="home-agent-panel">
      <textarea aria-label="创作需求" value={homePrompt} onChange={event=>setHomePrompt(event.target.value)} onKeyDown={event=>{if((event.metaKey||event.ctrlKey)&&event.key==='Enter'&&homePrompt.trim()){event.preventDefault();startGamePrototype()}}}/>
      <div className="home-composer-footer"><span><Sparkles size={16}/>Game Director</span><Button className="ui-button primary home-submit" aria-label="生成游戏原型" disabled={!homePrompt.trim()} onClick={startGamePrototype}><ArrowRight size={18}/></Button></div>
      </div></div>:<div key="tools" id="home-mode-panel" role="tabpanel" aria-labelledby="home-tools-tab" tabIndex={0} className="home-tool-grid">{homeTools.map(({label,icon:Icon,page:target})=><button key={target} onClick={()=>go(target)}><span><Icon size={18}/></span><strong>{label}</strong><ArrowRight size={15}/></button>)}</div>}
    </div>
   </section>
   {data.projects.length>0&&<section className="home-section" aria-labelledby="home-projects-title">
    <div className="home-section-heading"><h2 id="home-projects-title">最近项目</h2><button onClick={()=>go('projects')}>查看全部 <ArrowRight size={14}/></button></div>
    <div className="home-project-grid">{data.projects.slice(0,3).map(p=><button className="home-project-card" key={p.id} onClick={()=>{chooseProject(p.id);go('context')}}><div className="home-project-art">{projectArt(p)}</div><div className="home-project-info"><strong>{p.name}</strong><ArrowRight size={16}/></div></button>)}</div>
   </section>}
   {projectAssets.length>0&&<section className="home-section" aria-labelledby="home-assets-title">
    <div className="home-section-heading"><h2 id="home-assets-title">最近创作</h2><button onClick={()=>{setProjectFilter(project.id);go('assets')}}>查看全部 <ArrowRight size={14}/></button></div>
    <div className="asset-grid home-asset-grid">{projectAssets.slice(0,4).map(assetCard)}</div>
   </section>}
  </div>}

  {renderPage==='projects'&&<>{title('项目',data.projects.length>0?button('新建项目',setProjectDialog,true,<Plus size={16}/>):undefined)}{data.projects.length>0?<><div className="toolbar"><label className="search"><Search size={16}/><input aria-label="搜索项目" placeholder="搜索项目" value={search} onChange={e=>setSearch(e.target.value)}/></label></div><div className="project-grid">{data.projects.filter(p=>p.name.toLowerCase().includes(search.toLowerCase())).map(p=><article className={`project-tile ${p.id===project.id?'project-tile-active':''}`} key={p.id}>{projectArt(p)}<div className="tile-content"><div><h3>{p.name}</h3><p>{p.assetCount??'—'} 个资产</p></div>{button('打开项目',()=>{chooseProject(p.id);go('context')},false,<ArrowRight size={15}/>)}</div></article>)}</div></>:projectState.status==='error'?<section className="projects-empty projects-recovery"><FolderKanban size={24}/><strong>工作区暂不可用</strong><p role="alert">{projectState.error}</p><div className="button-row"><Button className="ui-button" onClick={()=>void projectState.refresh()}>重试</Button><Button className="ui-button" onClick={()=>void projectState.initialize()}>初始化新工作区</Button></div><small>如浏览器数据曾被清除，请先检查备份。</small></section>:<EmptyState title="暂无项目"><Button className="ui-button primary" onClick={setProjectDialog}><Plus size={16}/>新建项目</Button></EmptyState>}</>}
  {renderPage==='context'&&hasProject&&<>{title('Project Context',button('编辑上下文',()=>{setName(project.name);setGenre(project.genre);setDescription(project.description);setStyle(project.style);setProjectFormError('');projectAttempt.current=null;setDialog('context')}),<span>{project.name} / 项目上下文</span>)}<div className="tabs">{projectTabs.map(t=><button key={t.label} className={t.page==='context'?'selected':''} onClick={()=>{if(t.page==='assets')setProjectFilter(project.id);go(t.page)}}>{t.label}</button>)}</div><div className="context-grid">{panel('世界观与创作背景',<div className="panel-body context-intro"><div className="context-mark">{project.cover?<img className="concept-image" src={project.cover} alt=""/>:project.name.slice(0,1)}</div><div><span className="eyebrow">WORLD BUILDING</span><h3>{project.name}</h3><p>{project.description||'添加项目背景，帮助团队保持创作方向一致。'}</p><p className="muted">核心基调：{project.style||'尚未设置'}</p><div className="tag-row"><span className="tag">{project.genre}</span><span className="tag">项目上下文</span></div></div></div>,undefined,'context-world')}{panel('视觉风格参考',<div className="reference-grid">{['环境','角色','材质'].map((x,i)=><div className={`reference ref-${i}`} key={x}>{project.referenceImages[i]?<img className="concept-image" src={project.referenceImages[i]} alt="" loading="lazy"/>:<ImageIcon size={22}/>}<span>{x}</span></div>)}</div>)}{panel('项目级资产规范',<div className="spec-list">{Object.entries(projectSpecs).length?Object.entries(projectSpecs).map(([a,b])=><div key={a}><span className="spec-icon"><Box size={16}/></span><div><strong>{a}</strong><small>{b}</small></div></div>):<p className="empty">尚未设置项目级资产规范。</p>}</div>,<button className="text-link" onClick={()=>{setName(project.name);setGenre(project.genre);setDescription(project.description);setStyle(project.style);setSpecs({...projectSpecs});setProjectFormError('');projectAttempt.current=null;setDialog('spec')}}>编辑 <ArrowRight size={14}/></button>)}</div></>}
  {renderPage==='context'&&hasProject&&panel('关联任务',<FormalTaskList projectId={project.id} selectedId={selectedTaskId} onSelect={id=>{setSelectedTaskId(id);go('creative')}}/>)}
  {renderPage==='context'&&hasProject&&panel('任务上下文快照',<FormalTaskContextPanel projectId={project.id} selectedId={selectedTaskId}/>)}
  {renderPage==='creative'&&hasProject&&<>{title('Creative Workspace',button('打开画布',()=>go('canvas')),<span>{project.name} · Game Director 模拟工作台</span>)}<FormalAgentPanel project={project} selectedId={selectedTaskId} onSelect={setSelectedTaskId} onCanvas={()=>go('canvas')} onWorkflow={()=>go('workflow')} initialPrompt={homePrompt}/></>}
  {hasProject&&(renderPage==='assets'||renderPage==='detail')&&<Suspense fallback={<p role="status">正在载入资产…</p>}><AssetWorkspace key={project.id} projectId={project.id} projectName={project.name}/></Suspense>}
  {renderPage==='workflow'&&hasProject&&<Suspense fallback={<div className="panel panel-body" role="status">正在载入当前项目 Workflow…</div>}><WorkflowServiceWorkspace key={project.id} project={project} projects={data.projects}/></Suspense>}
  {renderPage==='review'&&hasProject&&<Suspense fallback={<p role="status">正在加载审核工作台…</p>}><ReviewWorkspace key={project.id} projectId={project.id}/></Suspense>}
  {renderPage==='export'&&hasProject&&<Suspense fallback={<p role="status">正在加载导出工作台…</p>}><ExportWorkspace key={project.id} projectId={project.id} projectName={project.name}/></Suspense>}
  </div></main>
  {dialog&&<div className="modal-backdrop" onMouseDown={()=>setDialog(null)}><div ref={dialogRef} className="modal" role="dialog" aria-modal="true" aria-labelledby="dialog-title" onMouseDown={e=>e.stopPropagation()}><div className="modal-head"><h2 id="dialog-title">{{project:'新建项目',asset:'创建资产',context:'编辑项目上下文',spec:'编辑规范'}[dialog]}</h2><button className="icon-btn" aria-label="关闭" onClick={()=>setDialog(null)}><X size={18}/></button></div>{dialog==='project'&&<div className="form-stack"><label>项目名称<input value={name} onChange={e=>setName(e.target.value)} placeholder="输入项目名称"/></label><label>项目类型<input value={genre} onChange={e=>setGenre(e.target.value)}/></label><label>项目描述<textarea value={description} onChange={e=>setDescription(e.target.value)}/></label><label>视觉风格<input value={style} onChange={e=>setStyle(e.target.value)}/></label>{projectFormError&&<div role="alert"><p>{projectFormError}</p>{projectFormError.includes("其他页面")&&<Button className="ui-button" onClick={()=>void projectState.refresh()}>重新读取项目</Button>}</div>}<div className="modal-actions">{button('取消',()=>setDialog(null))}<Button className="ui-button primary" disabled={projectBusy||!name.trim()||!description.trim()} onClick={()=>void createProject()}>{projectBusy?'创建中…':'创建项目'}</Button></div></div>}{dialog==='asset'&&<div className="form-stack"><label>项目<input readOnly value={project.name}/></label><label>资产名称<input value={name} onChange={e=>setName(e.target.value)} placeholder="输入资产名称"/></label><label>资产类型<Select label="资产类型" value={assetType} onValueChange={setAssetType} options={['角色','场景','道具','材质'].map(value=>({value,label:value}))}/></label><div className="modal-actions">{button('取消',()=>setDialog(null))}<Button className="ui-button primary" disabled={!name.trim()} onClick={createAsset}>创建资产</Button></div></div>}{dialog==='context'&&<div className="form-stack"><label>项目名称<input value={name} onChange={e=>setName(e.target.value)}/></label><label>项目类型<input value={genre} onChange={e=>setGenre(e.target.value)}/></label><label>世界观与创作背景<textarea rows={4} value={description} onChange={e=>setDescription(e.target.value)}/></label><label>核心基调<input value={style} onChange={e=>setStyle(e.target.value)}/></label><div className="modal-actions">{button('取消',()=>setDialog(null))}{projectFormError&&<div role="alert"><p>{projectFormError}</p>{projectFormError.includes("其他页面")&&<Button className="ui-button" onClick={()=>void projectState.refresh()}>重新读取项目</Button>}</div>}<Button className="ui-button primary" disabled={projectBusy||!name.trim()||!description.trim()} onClick={()=>void saveProject()}>{projectBusy?'保存中…':'保存更改'}</Button></div></div>}{dialog==='spec'&&<div className="form-stack">{['角色','场景','道具','材质'].map(type=><label key={type}>{type}<input value={specs[type]||''} onChange={e=>setSpecs(current=>({...current,[type]:e.target.value}))} placeholder="输入资产规范"/></label>)}<div className="modal-actions">{button('取消',()=>setDialog(null))}{projectFormError&&<div role="alert"><p>{projectFormError}</p>{projectFormError.includes("其他页面")&&<Button className="ui-button" onClick={()=>void projectState.refresh()}>重新读取项目</Button>}</div>}<Button className="ui-button primary" disabled={projectBusy} onClick={()=>void saveProject(specs)}>{projectBusy?'保存中…':'保存更改'}</Button></div></div>}</div></div>}
  {toast&&<div className="toast" role="status"><CheckCircle2 size={16}/>{toast}</div>}
 </div>
}
export default App

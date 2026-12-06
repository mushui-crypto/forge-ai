import {ModalDialog, ModalHeader, ModalBody, ModalFooter} from '@/components/ui/modal'
import {EmptyState} from '@/components/ui/empty-state'
import homeAgentsSelectedIcon from '@/assets/home-agents-selected.svg'
import { restoreDialogFocus } from '@/components/ui/dialog-focus'
import { demoCover } from './demo-covers'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useMaterialResource } from '@/app/service-access/material-preview'
import { Dialog, Popover, DropdownMenu } from 'radix-ui'
import { ArrowRight, Box, ClipboardCheck, ArrowDownToLine, Grid2X2, Layers3, Sparkles, Workflow, Check, ChevronDown, FolderKanban, Image, FileText, AudioLines, Film, PenLine, Plus } from 'lucide-react'
import { classifyProjectAsset, type ProjectAssetCategory } from '@/presentation/project-asset-categories'
import { apiClient, ApiClientError } from '@/api/client'
import { Button } from '@/components/ui/button'

const assetPreviewIcons: Partial<Record<ProjectAssetCategory, typeof Image>> = {
  text: FileText,
  audio: AudioLines,
  motion: Film,
  other: Box,
}

export type WorkspaceProject = {
  id: string
  name: string
  revision: number
  role: 'owner' | 'admin' | 'editor' | 'viewer'
  updatedAt: string
  lastActivityAt?: string
  deletionState?: 'pending' | 'failed'
}
export type WorkspaceEntry = Pick<WorkspaceProject, 'id' | 'name' | 'updatedAt' | 'lastActivityAt' | 'deletionState'> & {
  kind: 'project' | 'draft'
}
export type LibraryAsset = {
  id: string
  projectId: string
  name: string
  type: string
  tags?: string[]
  currentVersionId: string | null
  updatedAt: string
  materialId?: string | null
  materialMediaType?: string | null
  materialMock?: boolean
  currentMaterial?: {id:string;uri:string;mediaType:string|null;mock:boolean}|null
}

export function ProjectCover({entry,className}:{entry:WorkspaceEntry;className:string}){
  const draft=entry.kind==='draft'
  const Icon=draft?PenLine:FolderKanban
  const cover=draft?undefined:demoCover(entry.id)
  return <div className={className+' home-card-preview'} aria-hidden="true">
    {cover?<img className="concept-image" src={cover} alt="" loading="lazy"/>:
      <div className="home-card-placeholder">
        <strong>{Array.from(entry.name.trim())[0]?.toLocaleUpperCase()||<Icon size={28}/>}</strong>
        <Icon className="home-card-kind" size={16}/>
      </div>}
  </div>
}

function AssetCover({asset,className}:{asset:LibraryAsset;className:string}){
  const previewRef=useRef<HTMLDivElement>(null)
  const [visible,setVisible]=useState(false)
  useEffect(()=>{
    if(!previewRef.current||visible)return
    if(typeof IntersectionObserver==='undefined'){setVisible(true);return}
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){setVisible(true);observer.disconnect()}
    },{rootMargin:'160px'})
    observer.observe(previewRef.current)
    return ()=>observer.disconnect()
  },[visible])
  const material=asset.currentMaterial??(asset.materialId?{id:asset.materialId,mediaType:asset.materialMediaType??null,mock:asset.materialMock===true}:null)
  const supported=Boolean(material&&!material.mock&&['image/png','image/jpeg','image/webp'].includes(material.mediaType??''))
  const preview=useMaterialResource(asset.projectId,supported?material!.id:undefined,'thumbnail',visible&&supported)
  const cover=preview.url
  const Icon=assetPreviewIcons[classifyProjectAsset(asset)]??Image
  return <div ref={previewRef} className={className+' home-card-preview'}>
    {preview.imageFailed?<button type="button" aria-label="重新加载图片" onClick={event=>{event.stopPropagation();preview.retry()}}>重试</button>:cover?<img className="concept-image" src={cover} alt="" loading="lazy" decoding="async" onError={preview.reportImageError} onLoad={preview.reportImageLoad}/>:
      <div className="home-card-placeholder"><Icon size={28}/></div>}
  </div>
}

type AssetPage = {items:LibraryAsset[];nextCursor:string|null}
type LibraryResult = {assets:LibraryAsset[];error:string;expired?:boolean;loaded:boolean;nextCursor:string|null;loadingMore:boolean}
export function useLibraryAssets(enabled:boolean,authEpoch:number) {
  const [result,setResult]=useState<LibraryResult>({assets:[],error:'',loaded:false,nextCursor:null,loadingMore:false})
  const loading=useRef(false)
  const generation=useRef(0)
  useEffect(()=>{
    const request=++generation.current
    loading.current=false
    if(!enabled){setResult({assets:[],error:'',loaded:false,nextCursor:null,loadingMore:false});return}
    const controller=new AbortController()
    setResult({assets:[],error:'',loaded:false,nextCursor:null,loadingMore:false})
    void apiClient.get<AssetPage>('/api/v1/library/assets?limit=50',controller.signal).then(page=>{
      if(!controller.signal.aborted&&request===generation.current)setResult({assets:page.items,error:'',loaded:true,nextCursor:page.nextCursor,loadingMore:false})
    }).catch(reason=>{
      if(!controller.signal.aborted&&request===generation.current)setResult({assets:[],error:reason instanceof Error?reason.message:'资产加载失败。',expired:reason instanceof ApiClientError&&reason.status===401,loaded:true,nextCursor:null,loadingMore:false})
    })
    return ()=>controller.abort()
  },[enabled,authEpoch])
  const loadMore=useCallback(async()=>{
    if(!enabled||!result.nextCursor||loading.current)return
    const request=generation.current
    loading.current=true;setResult(current=>({...current,loadingMore:true}))
    try{
      const page=await apiClient.get<AssetPage>(`/api/v1/library/assets?limit=50&cursor=${encodeURIComponent(result.nextCursor)}`)
      if(request===generation.current)setResult(current=>({assets:[...current.assets,...page.items],error:'',loaded:true,nextCursor:page.nextCursor,loadingMore:false}))
    }catch(reason){if(request===generation.current)setResult(current=>({...current,error:reason instanceof Error?reason.message:'资产加载失败。',loadingMore:false}))}
    finally{if(request===generation.current)loading.current=false}
  },[enabled,result.nextCursor])
  return {...result,loadMore}
}

export function useRecentAssets(enabled:boolean,authEpoch:number){
  const [result,setResult]=useState<{assets:LibraryAsset[];loaded:boolean}>({assets:[],loaded:false})
  useEffect(()=>{
    if(!enabled){setResult({assets:[],loaded:false});return}
    const controller=new AbortController()
    void apiClient.get<{items:LibraryAsset[]}>('/api/v1/library/assets/recent',controller.signal)
      .then(value=>{if(!controller.signal.aborted)setResult({assets:value.items,loaded:true})})
      .catch(()=>{if(!controller.signal.aborted)setResult({assets:[],loaded:true})})
    return ()=>controller.abort()
  },[enabled,authEpoch])
  return result
}

export function ProjectPicker({ projects, projectId, onSelect, onCreate }: {
  projects: WorkspaceProject[]
  projectId: string
  onSelect: (id: string) => void
  onCreate?: (opener: HTMLElement | null) => void
}) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const searchInput = useRef<HTMLInputElement>(null)
  const pickerTrigger = useRef<HTMLButtonElement>(null)
  const openingCreate = useRef(false)
  const project = projects.find(item => item.id === projectId)
  const matches = projects.filter(item => item.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))

  return <Popover.Root open={open} onOpenChange={value => { setOpen(value); if (!value) setSearch('') }}>
    <Popover.Trigger asChild>
      <Button ref={pickerTrigger} type="button" className="ui-button server-context-trigger" aria-label={`当前项目：${project?.name ?? '选择项目'}`}>
        <FolderKanban size={15}/><span>{project?.name ?? '选择项目'}</span><ChevronDown size={14}/>
      </Button>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className="server-context-popover" align="start" sideOffset={6} collisionPadding={12}
        onOpenAutoFocus={event => { event.preventDefault(); searchInput.current?.focus() }}
        onCloseAutoFocus={event => { if (openingCreate.current) { event.preventDefault(); openingCreate.current = false } }}>
        <input ref={searchInput} aria-label="搜索项目" placeholder="搜索项目" value={search} onChange={event => setSearch(event.target.value)}/>
        <div className="server-context-options">
          {matches.length === 0 && <p>没有匹配的项目</p>}
          {matches.map(item => <Button key={item.id} type="button" className="ui-button" aria-pressed={item.id === projectId}
            onClick={() => { onSelect(item.id); setOpen(false); setSearch('') }}>
            <span>{item.name}</span>{item.id === projectId && <Check size={15}/>}
          </Button>)}
        </div>
        {onCreate && <Button type="button" className="ui-button" onClick={() => { openingCreate.current = true; setOpen(false); setSearch(''); onCreate(pickerTrigger.current) }}><Plus size={15}/>新建项目</Button>}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>
}

export function NewProjectDialog({ open, onOpenChange, onCreate, opener }: {
  open: boolean
  opener: HTMLElement | null
  onOpenChange: (open: boolean) => void
  onCreate: (name: string) => Promise<void>
}) {
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const nameInput = useRef<HTMLInputElement>(null)

  function changeOpen(value: boolean) {
    if (busy) return
    if (!value) { setName(''); setError('') }
    onOpenChange(value)
  }

  return <ModalDialog open={open} onOpenChange={changeOpen} size="md" busy={busy} contentClassName="server-project-dialog"
    onOpenAutoFocus={event => { event.preventDefault(); nameInput.current?.focus() }}
    onCloseAutoFocus={event => restoreDialogFocus(event, opener)}>
    <ModalHeader title="新建项目" closeLabel="关闭"/>
    <form className="server-form" onSubmit={async event => {
      event.preventDefault()
      if (busy || !name.trim()) return
      setBusy(true)
      setError('')
      try {
        await onCreate(name.trim())
        setName('')
        onOpenChange(false)
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : '创建项目失败。')
      } finally {
        setBusy(false)
      }
    }}>
      <ModalBody className="server-form">
        <label>项目名称<input ref={nameInput} className="workspace-field" placeholder="输入项目名称" value={name} onChange={event => setName(event.target.value)} maxLength={120} required disabled={busy}/></label>
      </ModalBody>
      <ModalFooter error={error}>
        <Dialog.Close asChild><Button type="button" variant="outline" disabled={busy}>取消</Button></Dialog.Close>
        <Button type="submit" variant="brand" disabled={busy || !name.trim()}>{busy ? '正在创建…' : '创建项目'}</Button>
      </ModalFooter>
    </form>
  </ModalDialog>
}

const homeTools = [
  ['canvas','画布',Grid2X2], ['library','资产库',Box], ['workflows','Workflow',Workflow],
  ['agent','任务记录',FileText], ['reviews','审核',ClipboardCheck], ['exports','导出',ArrowDownToLine], ['community','创作者社区',Layers3],
] as const

const homePromptTemplates = [
  { label: '2D 横版动作闯关', prompt: '我想做一个暗黑奇幻风格的 2D 横版动作闯关游戏，主角手持长矛在废墟钟楼探索，请先帮我梳理核心玩法、视觉风格与首阶段资产清单。' },
  { label: '俯视角像素收集', prompt: '我想做一个俯视角像素风地牢收集游戏，玩家在随机房间躲避机关并收集遗物，请帮我制定基础设定、美术规范与首批资产计划。' },
  { label: '轻量叙事解谜', prompt: '我想做一个手绘悬疑风格的轻量叙事解谜游戏，通过场景线索和角色对白推进剧情，请帮我生成世界观设定、视觉方向与开发计划。' },
] as const

export function CreationHome({ projects, entries, projectId, assets, prompt, onPrompt, onSelect, onCreate, onEntry, onDeleteProject, onAsset, onSend, onTools, sending, sendDisabled, retrying, draftBusy }: {
  projects: WorkspaceProject[]
  entries: WorkspaceEntry[]
  projectId: string
  assets: LibraryAsset[]
  prompt: string
  onPrompt: (value: string) => void
  onSelect: (id: string) => void
  onCreate: (opener: HTMLElement | null) => void
  onEntry: (entry: WorkspaceEntry) => void
  onDeleteProject?: (id:string,opener:HTMLElement) => void
  onAsset: (asset: LibraryAsset) => void
  onSend: () => void
  onTools: (tab: typeof homeTools[number][0] | 'projects') => void
  sending: boolean
  sendDisabled: boolean
  retrying: boolean
  draftBusy: boolean
}) {
  const [mode,setMode]=useState<'agents'|'tools'>('agents')
  const textareaRef=useRef<HTMLTextAreaElement>(null)
  const recentEntries=entries.slice(0,3)
  const recentAssets=[...assets].sort((a,b)=>Date.parse(b.updatedAt)-Date.parse(a.updatedAt)).slice(0,4)
  const canSend=!sending&&!sendDisabled&&!!prompt.trim()
  return <div className="home-dashboard">
    <section className="home-hero" aria-labelledby="home-title">
      <div className="home-hero-content">
        <h1 id="home-title">今天，想创造什么？</h1>
        <div className="home-mode-switch" role="tablist" aria-label="创作模式" onKeyDown={event=>{
          if(event.key!=='ArrowLeft'&&event.key!=='ArrowRight')return
          const next=event.currentTarget.querySelector<HTMLButtonElement>('[aria-selected="false"]')
          event.preventDefault()
          next?.focus()
          next?.click()
        }}>
          {(['agents','tools'] as const).map(value=><button key={value} id={`home-${value}-tab`} aria-controls="home-mode-panel" role="tab" tabIndex={mode===value?0:-1} aria-selected={mode===value} onClick={()=>setMode(value)}>
            {value==='agents'?<>{mode==='agents'?<img src={homeAgentsSelectedIcon} alt=""/>:<Sparkles size={16} aria-hidden="true"/>}AI 导演</>:<><Grid2X2 size={16} aria-hidden="true"/>创作工具</>}
          </button>)}
        </div>
        {mode==='agents'?<div key="agents" className="home-composer"><form id="home-mode-panel" role="tabpanel" aria-labelledby="home-agents-tab" className="home-agent-panel" onSubmit={event=>{event.preventDefault();if(canSend)onSend()}}>
          <textarea ref={textareaRef} aria-label="创作需求" placeholder="描述你想做的游戏世界、角色设定或玩法机制，例如：做一个暗黑奇幻风格的 2D 横版动作闯关原型…" maxLength={12000} rows={3} value={prompt} readOnly={sending||retrying} onChange={event=>onPrompt(event.target.value)} onKeyDown={event=>{if((event.metaKey||event.ctrlKey)&&event.key==='Enter'&&canSend){event.preventDefault();onSend()}}}/>
          <div className="home-prompt-templates" role="group" aria-label="开局模板">
            {homePromptTemplates.map(item=><button key={item.label} type="button" className="home-template-chip" disabled={sending||retrying} onClick={()=>{onPrompt(item.prompt);textareaRef.current?.focus()}}>{item.label}</button>)}
          </div>
          <div className="home-composer-footer">
            <ProjectPicker projects={projects} projectId={projectId} onSelect={onSelect} onCreate={onCreate}/>
            <span><Sparkles size={16}/>AI 导演</span>
            <Button className="ui-button primary home-submit" aria-label={sending?'发送中…':retrying?'重试发送':'发送创作需求'} title={sending?'发送中…':retrying?'重试发送':'发送创作需求'} disabled={!canSend}>{sending?<span role="status">…</span>:<ArrowRight size={18}/>}</Button>
          </div>
        </form></div>:<div key="tools" id="home-mode-panel" role="tabpanel" aria-labelledby="home-tools-tab" className="home-tool-grid">
          {homeTools.map(([tab,label,Icon])=>(tab!=='agent'||projects.some(project=>project.id===projectId&&!project.deletionState))&&<button key={tab} onClick={()=>onTools(tab)}><span><Icon size={18}/></span><strong>{label}</strong><ArrowRight size={15}/></button>)}
        </div>}
      </div>
    </section>
    <section className="home-section" aria-labelledby="home-projects-title">
      <div className="home-section-heading"><h2 id="home-projects-title">最近项目</h2><div><button onClick={()=>onTools('projects')}>查看全部 <ArrowRight size={14}/></button><button onClick={event=>onCreate(event.currentTarget)}>新建项目 <Plus size={14}/></button></div></div>
      <div className="home-project-grid">
        {!draftBusy&&!recentEntries.length&&<EmptyState title="暂无最近项目"/>}
        {recentEntries.map(entry=>{
          const draft=entry.kind==='draft'
          return <div className="home-project-card-wrap" key={entry.kind+':'+entry.id}><button type="button" className="home-project-card"
            aria-label={draft?`草稿：${entry.name}`:undefined} disabled={draft&&draftBusy} onClick={()=>onEntry(entry)}>
            <ProjectCover entry={entry} className="home-project-art"/>
            <div className="home-project-info"><strong>{entry.name}</strong>{draft&&<small>草稿</small>}<ArrowRight size={16} aria-hidden="true"/></div>
          </button>{!draft&&projects.find(p=>p.id===entry.id)?.role==='owner'&&onDeleteProject&&<DropdownMenu.Root><DropdownMenu.Trigger asChild><Button variant="ghost" aria-label={`项目操作：${entry.name}`}>⋯</Button></DropdownMenu.Trigger><DropdownMenu.Portal><DropdownMenu.Content className="canvas-file-menu"><DropdownMenu.Separator/><DropdownMenu.Item className="danger-trigger" onSelect={()=>onDeleteProject(entry.id,document.activeElement as HTMLElement)}>删除项目</DropdownMenu.Item></DropdownMenu.Content></DropdownMenu.Portal></DropdownMenu.Root>}</div>
        })}
      </div>
    </section>
    {recentAssets.length>0&&<section className="home-section" aria-labelledby="home-assets-title">
      <div className="home-section-heading"><h2 id="home-assets-title">最近创作</h2><button onClick={()=>onTools('library')}>查看全部 <ArrowRight size={14}/></button></div>
      <div className="asset-grid home-asset-grid">
        {recentAssets.map(asset=><article className="asset-card" key={asset.id} onClick={()=>onAsset(asset)}>
          <AssetCover asset={asset} className="home-asset-preview"/>
          <div className="asset-card-info"><div><button type="button" onClick={event=>{event.stopPropagation();onAsset(asset)}}><strong>{asset.name}</strong></button><small>{asset.type}</small></div></div>
        </article>)}
      </div>
    </section>}
  </div>
}

export function GlobalAssetLibrary({ assets, projects, loaded, hasMore, loadingMore, onLoadMore, onAsset }: {
  assets: LibraryAsset[]
  projects: WorkspaceProject[]
  loaded: boolean
  hasMore:boolean
  loadingMore:boolean
  onLoadMore:()=>void
  onAsset: (asset: LibraryAsset) => void
}) {
  const sorted = [...assets].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
  return <section className="workspace-wide-page" aria-labelledby="asset-library-title">
    <div className="workspace-page-heading"><h1 id="asset-library-title">资产库</h1></div>
    <div className="server-global-assets">
    {!loaded ? <p role="status">正在加载资产…</p> : sorted.length === 0 ? <EmptyState title="暂无资产"/> : sorted.map(asset =>
      <article className="server-creation-item server-library-card" key={`${asset.projectId}:${asset.id}`} onClick={() => onAsset(asset)}>
        <AssetCover asset={asset} className="server-library-cover"/>
        <span className="server-library-meta">
          <button type="button" onClick={event=>{event.stopPropagation();onAsset(asset)}}><strong title={asset.name}>{asset.name}</strong></button>
          <small>{asset.type} · {projects.find(project => project.id === asset.projectId)?.name}</small>
          <time dateTime={asset.updatedAt}>{new Date(asset.updatedAt).toLocaleDateString()}</time>
        </span>
      </article>)}
    </div>
    {hasMore&&<div className="workspace-page-actions"><Button variant="outline" className="ui-button" onClick={onLoadMore} disabled={loadingMore}>{loadingMore?'正在加载…':'加载更多资产'}</Button></div>}
  </section>
}

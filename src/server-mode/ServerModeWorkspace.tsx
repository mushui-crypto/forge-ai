import { readTextPromotionIntent, textPromotionStorageKey, writeTextPromotionIntent } from './promotion-intent'
import { TextExportPanel, type TextExportRecord } from './TextExportPanel'
import {ServerConnectionCanvas} from './ServerConnectionCanvas'
import { CanvasBindings } from './CanvasBindings'
import { lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Boxes, Check, Cloud, Download, Eye, FolderKanban, LoaderCircle, LogOut, Plus, RefreshCw, Shield, Trash2, Upload, Workflow } from 'lucide-react'
import { apiClient, ApiClientError } from '@/api/client'
import { Button } from '@/components/ui/button'
import './server-mode.css'
import './storage.css'
const MembershipWorkspace=lazy(()=>import('@/membership/MembershipWorkspace'))

type User = { id: string; email: string; displayName: string }
type Project = { id: string; name: string; revision: number; role: 'owner'|'admin'|'editor'|'viewer' }
type CanvasDocument={id:string;projectId:string;revision:number;objectIds:string[];createdAt:string;updatedAt:string}
type CanvasObject={id:string;projectId:string;documentId:string;kind:'text';position:{x:number;y:number};size:{width:number;height:number};content:{text:string};references:never[];source:{kind:'manual'};revision:number}
type AssetRecord={id:string;name:string;revision:number;currentVersionId?:string;description?:string;tags?:string[];deletedAt?:string|null}
type AssetVersionRecord={id:string;versionNumber:number}
type ServerMaterial={projectId:string;materialId:string;uri:string;originalFileName:string;mediaType:string;sizeBytes:number;sha256:string;storageState:string;createdAt:string}
type UploadSession={id:string;original_file_name:string;declared_media_type:string;declared_size_bytes:string;status:string;expires_at:string}
type Tab = 'overview'|'canvas'|'assets'|'tasks'|'workflows'|'reviews'|'exports'|'members'
const tabs: {id:Tab;label:string;icon:typeof Boxes}[] = [
  {id:'overview',label:'概览',icon:FolderKanban},{id:'canvas',label:'画布',icon:Boxes},{id:'assets',label:'资产',icon:Boxes},
  {id:'tasks',label:'任务',icon:Workflow},{id:'workflows',label:'Workflow',icon:Workflow},{id:'reviews',label:'审核',icon:Check},{id:'exports',label:'导出',icon:Cloud},{id:'members',label:'成员',icon:Shield},
]
const labelRole = (role:string) => ({owner:'Owner',admin:'Admin',editor:'Editor',viewer:'Viewer'}[role] ?? role)
const formatRunElapsed = (run:Record<string,unknown>) => {
  const start=Date.parse(String(run.startedAt??''))
  if(!Number.isFinite(start))return null
  const end=Date.parse(String(run.completedAt??'')),seconds=Math.floor(Math.max(0,(Number.isFinite(end)?end:Date.now())-start)/1000)
  if(seconds===0)return '不足 1 秒'
  if(seconds<60)return `${seconds} 秒`
  const minutes=Math.floor(seconds/60),remainder=seconds%60
  if(minutes<60)return `${minutes} 分 ${remainder} 秒`
  const hours=Math.floor(minutes/60),remainingMinutes=minutes%60
  if(hours<24)return `${hours} 小时 ${remainingMinutes} 分`
  return `${Math.floor(hours/24)} 天 ${hours%24} 小时`
}

type PromotionState =
  | {status:'submitting'}
  | {status:'succeeded';assetId:string}
  | {status:'failed';message:string}
  | {status:'confirming';checking:boolean}
const promotionFailureMessages:Record<string,string>={
  OUTPUT_UNAVAILABLE:'源媒体不可用或完整性验证失败。',
  MEDIA_PROMOTION_UNAVAILABLE:'媒体存储或配额尚未就绪。',
  MEDIA_WORKER_BUSY:'媒体验证服务繁忙，请稍后重试。',
  MEDIA_WORKER_UNAVAILABLE:'媒体验证服务暂不可用。',
  MEDIA_WORKER_TIMEOUT:'媒体验证超时，请重试。',
  MEDIA_WORKER_QUARANTINED:'媒体验证服务处于隔离状态。',
  MEDIA_WORKER_REJECTED:'媒体验证未通过。',
  MEDIA_QUOTA_EXCEEDED:'项目或工作流媒体配额已用尽。',
  NOT_FOUND:'输出不可用，或当前账号没有保存权限。',
  IDEMPOTENCY_CONFLICT:'此输出已用其他参数保存，请刷新页面查看。',
}

type OutputRow = {outputId:string;dataType:string;mediaType?:string;simulation:boolean;promotedAssetId?:string|null}

type OutputPage = {items:{slots?:OutputRow[]}[];nextCursor:string|null}

function workflowOutputsPath(path:string,executionId:string,cursor:string|null){
  const query=cursor? `?cursor=${encodeURIComponent(cursor)}` : ''
  return `${path}/workflows/executions/${encodeURIComponent(executionId)}/outputs${query}` as `/api/v1/${string}`
}

function outputPromotionPath(path:string,executionId:string,outputId:string){
  return `${path}/workflows/executions/${encodeURIComponent(executionId)}/outputs/${encodeURIComponent(outputId)}/promote` as `/api/v1/${string}`
}

// Opt in only when launching the C02-04B integration browser against the SSH tunnel.
const integrationTimeout=import.meta.env.DEV&&import.meta.env.VITE_C02_04B_INTEGRATION==='true'?{timeoutMs:60_000}:undefined

function TextPromotionControls({row,route,userId,onOpenAsset}:{
  row:OutputRow;route:`/api/v1/${string}`;userId:string;onOpenAsset:(assetId:string)=>void
}){
  const storageKey=textPromotionStorageKey(userId,route)
  const [saved,setSaved]=useState(()=>{
    try{return {intent:readTextPromotionIntent(sessionStorage,storageKey),blocked:false}}
    catch{return {intent:null,blocked:true}}
  })
  const [name,setName]=useState('')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [newIntent,setNewIntent]=useState(false)
  const submitting=useRef(false)
  const intent=newIntent?null:saved.intent
  const submit=async()=>{
    if(submitting.current||saved.blocked||(!intent&&!name.trim()))return
    submitting.current=true
    setBusy(true)
    setError('')
    try{
      const command=intent??{key:crypto.randomUUID(),name:name.trim()}
      writeTextPromotionIntent(sessionStorage,storageKey,command)
      setSaved({intent:command,blocked:false})
      setNewIntent(false)
      try{
        const result=await apiClient.post<{asset:{id:string}}>(route,{outputId:row.outputId,name:command.name},command.key,integrationTimeout)
        if(!result?.asset?.id)throw new Error('Missing asset identity')
        const completed={...command,assetId:result.asset.id}
        setSaved({intent:completed,blocked:false})
        writeTextPromotionIntent(sessionStorage,storageKey,completed)
      }catch(reason){
        if(reason instanceof ApiClientError&&reason.status===422&&!reason.retryable){
          // This response rejected the submitted payload. Keep its identity until an explicit new submission.
          setError('保存请求未通过校验。')
        }else{
          setError('暂未确认保存结果，请恢复本次提交。')
        }
      }
    }catch{
      setError('无法保存恢复记录，请检查浏览器存储后重试。')
    }finally{
      submitting.current=false
      setBusy(false)
    }
  }
  if(saved.blocked)return <small className="server-output-feedback" role="alert">无法读取保存记录，请检查浏览器存储。</small>
  const savedAssetId=intent?.assetId
  if(savedAssetId)return <>
    <span role="status">已保存</span><Button className="ui-button" onClick={()=>onOpenAsset(savedAssetId)}>查看资产</Button>
    <Button className="ui-button" onClick={()=>{setName('');setNewIntent(true);setError('')}}>新建资产</Button>
  </>
  return <>
    <input aria-label="资产名称" placeholder="资产名称" maxLength={160} disabled={busy||!!intent}
      value={intent?.name??name} onChange={event=>setName(event.target.value)}/>
    <Button className="ui-button primary" disabled={busy||(!intent&&!name.trim())} onClick={()=>void submit()}>
      {busy?'正在保存…':intent?'恢复保存':'另存为资产'}
    </Button>
    {!busy&&intent&&!error&&<small className="server-output-feedback" role="status">结果待确认</small>}
    {error&&<small className="server-output-feedback" role="alert">{error}</small>}
    {error==='保存请求未通过校验。'&&<Button className="ui-button" onClick={()=>{setName(intent?.name??'');setNewIntent(true);setError('')}}>修改后新建</Button>}
  </>
}

function WorkflowOutputRows({executionId,path,userId,names,setNames,states,onPromote,onConfirm,onOpenAsset}:{
  executionId:string;path:string;userId:string;names:Record<string,string>
  setNames:React.Dispatch<React.SetStateAction<Record<string,string>>>
  states:Record<string,PromotionState>
  onPromote:(executionId:string,outputId:string)=>void
  onConfirm:(executionId:string,outputId:string)=>void
  onOpenAsset:(assetId:string)=>void
}){
  const [rows,setRows]=useState<OutputRow[]>([])
  const [page,setPage]=useState({cursor:null as string|null,loading:true,error:''})
  const request=useRef<AbortController|null>(null)
  const seenCursors=useRef(new Set<string>())
  const loadPage=useCallback(async(cursor:string|null)=>{
    if(request.current)return
    const controller=new AbortController()
    request.current=controller
    setPage({cursor,loading:true,error:''})
    try{
      const value=await apiClient.get<OutputPage>(workflowOutputsPath(path,executionId,cursor),controller.signal,integrationTimeout)
      if(controller.signal.aborted)return
      if(value.nextCursor&&(value.nextCursor===cursor||seenCursors.current.has(value.nextCursor)))throw new Error('Repeated output cursor')
      if(cursor)seenCursors.current.add(cursor)
      const additions=value.items.flatMap(item=>item.slots??[]).filter(row=>row.dataType==='text@1'||row.dataType==='material.image@1'&&(row.mediaType==='image/png'||row.mediaType==='image/jpeg'))
      setRows(previous=>[...new Map([...previous,...additions].map(row=>[row.outputId,row])).values()])
      setPage({cursor:value.nextCursor,loading:false,error:''})
    }catch{
      if(!controller.signal.aborted)setPage({cursor,loading:false,error:'读取输出失败。'})
    }finally{
      if(request.current===controller)request.current=null
    }
  },[executionId,path])
  useEffect(()=>{
    void loadPage(null)
    return ()=>{request.current?.abort();request.current=null}
  },[loadPage])
  return <div className="server-output-list">{rows.map(row=>{
    const id=row.outputId,image=row.dataType==='material.image@1',state=states[id]
    if(!image)return <div className="server-output-row" key={id}>
      <div><strong>Text</strong><small>{id.slice(0,12)}{row.simulation?' · Simulation':''}</small></div>
      <TextPromotionControls row={row} route={outputPromotionPath(path,executionId,id)} userId={userId} onOpenAsset={onOpenAsset}/>
    </div>
    const assetId=state?.status==='succeeded'?state.assetId:row.promotedAssetId
    const pending=state?.status==='submitting'||state?.status==='confirming'
    return <div className="server-output-row" key={id} aria-busy={!assetId&&(state?.status==='submitting'||state?.status==='confirming'&&state.checking)}>
      <div><strong>{row.mediaType==='image/png'?'PNG':row.mediaType==='image/jpeg'?'JPEG':'Text'}</strong><small>{id.slice(0,12)}{row.simulation?' · Simulation':''}</small></div>
      {assetId?<><span role="status">已保存</span><Button className="ui-button" onClick={()=>onOpenAsset(assetId)}>查看资产</Button></>:<>
        <input aria-label="资产名称" placeholder="资产名称" disabled={pending} value={names[id]??''}
          onChange={event=>setNames(current=>({...current,[id]:event.target.value}))}/>
        {state?.status==='confirming'
          ?<Button className="ui-button" disabled={state.checking} onClick={()=>onConfirm(executionId,id)}>刷新状态</Button>
          :<Button className="ui-button primary" disabled={pending||!names[id]?.trim()} onClick={()=>{if(!assetId)onPromote(executionId,id)}}>
            {state?.status==='submitting'?<><LoaderCircle aria-hidden="true" className="motion-safe:animate-spin"/>正在保存…</>:state?.status==='failed'?'重试':'另存为资产'}
          </Button>}
        {state?.status==='confirming'&&<small className="server-output-feedback" role="status">{state.checking?'正在确认结果…':'结果待确认'}</small>}
        {state?.status==='failed'&&<small className="server-output-feedback" role="alert">{state.message}</small>}
      </>}
    </div>
  })}
    {page.loading&&<p className="server-note" role="status">正在加载输出…</p>}
    {page.error&&<div><p className="server-note" role="alert">{page.error}</p><Button className="ui-button" onClick={()=>void loadPage(page.cursor)}>重试读取</Button></div>}
    {!page.loading&&!page.error&&page.cursor&&<div><Button className="ui-button" onClick={()=>void loadPage(page.cursor)}>加载更多输出</Button></div>}
    {!rows.length&&!page.loading&&!page.error&&!page.cursor&&<p className="server-note">暂无可资产化输出。</p>}
  </div>
}

export default function ServerModeWorkspace() {
  const [user,setUser]=useState<User|null>(null),[projects,setProjects]=useState<Project[]>([]),[projectId,setProjectId]=useState(''),[tab,setTab]=useState<Tab>(()=>new URLSearchParams(location.search).has('invite')?'members':'overview')
  const [data,setData]=useState<unknown>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[authMode,setAuthMode]=useState<'login'|'register'>('login')
  const [taskIntent,setTaskIntent]=useState(''),[taskMode,setTaskMode]=useState<'mock'|'tokenbox'>('mock'),[taskSelection,setTaskSelection]=useState(''),[taskDetails,setTaskDetails]=useState<Record<string,{task:Record<string,unknown>;plan:Record<string,unknown>|null;runs:Record<string,unknown>[];invocations:Record<string,unknown>[];planDetail?:{goal:string;steps:{id:string;title:string;tool:string}[];runtimeMode:string}|null}>>({})
  const [email,setEmail]=useState(''),[password,setPassword]=useState(''),[displayName,setDisplayName]=useState(''),[newName,setNewName]=useState('')
  const [canvas,setCanvas]=useState<{document:CanvasDocument;objects:CanvasObject[]}|null>(null),[canvasText,setCanvasText]=useState('')
  const [materials,setMaterials]=useState<ServerMaterial[]>([]),[uploads,setUploads]=useState<UploadSession[]>([]),[uploadFile,setUploadFile]=useState<File|null>(null),[uploadId,setUploadId]=useState(''),[uploadProgress,setUploadProgress]=useState<number|null>(null),[preview,setPreview]=useState<{url:string;material:ServerMaterial}|null>(null)
  const uploadRequest=useRef<XMLHttpRequest|null>(null)
  const [assetData,setAssetData]=useState<{asset:AssetRecord;versions:AssetVersionRecord[]}|null>(null),[assetVersionMaterials,setAssetVersionMaterials]=useState<Record<string,ServerMaterial[]>>({}),[selectedVersionMaterial,setSelectedVersionMaterial]=useState<Record<string,string>>({}),[assetName,setAssetName]=useState(''),[assetDescription,setAssetDescription]=useState(''),[assetTags,setAssetTags]=useState('')
  const [workflowNames,setWorkflowNames]=useState<Record<string,string>>({}),[promotionNames,setPromotionNames]=useState<Record<string,string>>({})
  const [promotionStates,setPromotionStates]=useState<Record<string,PromotionState>>({})
  const promotionStateRef=useRef<Record<string,PromotionState>>({})
  function setPromotionState(id:string,state:PromotionState){
    promotionStateRef.current[id]=state
    setPromotionStates(current=>({...current,[id]:state}))
  }
  const requestEpoch=useRef(0),[authEpoch,setAuthEpoch]=useState(0)
  const project=projects.find(item=>item.id===projectId) ?? null
  const path=useMemo(()=>projectId?`/api/v1/projects/${encodeURIComponent(projectId)}` as const:'', [projectId])
  const refresh=useCallback(async()=>{
    requestEpoch.current++;setData(null);setCanvas(null);setTaskDetails({});setWorkflowNames({});setBusy(true);setError('')
    try {
      const result=await apiClient.get<{user:User}>('/api/v1/auth/me');setUser(result.user)
      const list=await apiClient.get<{projects:Project[]}>('/api/v1/projects');setProjects(list.projects)
      setProjectId(current=>list.projects.some(item=>item.id===current)?current:list.projects[0]?.id??'')
    } catch(reason) {
      setUser(null);setProjects([]);setProjectId('')
      setError(reason instanceof ApiClientError && reason.status!==401 ? reason.message : '')
    } finally {setAuthEpoch(value=>value+1);setBusy(false)}
  },[])
  useEffect(()=>{void refresh();const hide=()=>{if(document.hidden){requestEpoch.current++;setData(null);setCanvas(null);setTaskDetails({});setWorkflowNames({})}else void refresh()};document.addEventListener('visibilitychange',hide);return()=>document.removeEventListener('visibilitychange',hide)},[refresh])
  const loadTab=useCallback(async()=>{
    const epoch=++requestEpoch.current
    const acceptData=(value:unknown)=>{if(epoch===requestEpoch.current)setData(value)}
    setData(null);setTaskDetails({});setWorkflowNames({});setCanvas(null)
    if(!path||tab==='members'){setData(null);return}
    setBusy(true);setError('')
    if(tab==='overview'){
      try{acceptData(await apiClient.get(`${path}` as `/api/v1/${string}`))}
      catch(reason){if(epoch===requestEpoch.current){setData(null);setError(reason instanceof Error?reason.message:'请求失败。')}}
      finally{if(epoch===requestEpoch.current)setBusy(false)}
      return
    }
    const routes:Record<Exclude<Tab,'overview'|'members'>,string>={canvas:'/canvases',assets:'/assets',tasks:'/tasks',workflows:'/workflows/definitions',reviews:'/reviews',exports:'/exports'}
    try {const loaded=await apiClient.get(`${path}${routes[tab]}` as `/api/v1/${string}`,undefined,tab==='workflows'?integrationTimeout:undefined);if(tab==='workflows'){const executions=await apiClient.get<{executions:Record<string,unknown>[]}>(`${path}/workflows/executions` as `/api/v1/${string}`,undefined,integrationTimeout);acceptData({...loaded as Record<string,unknown>,executions:executions.executions})}else acceptData(loaded);if(tab==='assets'){try{const files=await apiClient.get<{materials:ServerMaterial[]}>(`${path}/storage/materials` as `/api/v1/${string}`);setMaterials(files.materials);if(['owner','editor'].includes(project?.role??'')){const pending=await apiClient.get<{uploads:UploadSession[]}>(`${path}/storage/uploads` as `/api/v1/${string}`);setUploads(pending.uploads)}else setUploads([])}catch(reason){setMaterials([]);setUploads([]);setError(reason instanceof Error?reason.message:'服务端对象存储尚未配置。')}}}
    catch(reason){if(epoch===requestEpoch.current){setData(null);setError(reason instanceof Error?reason.message:'请求失败。')}}
    finally{if(epoch===requestEpoch.current)setBusy(false)}
  },[path,tab,project?.role,authEpoch])
  useEffect(()=>{void loadTab()},[loadTab])
  const mutate=async(operation:()=>Promise<unknown>)=>{setBusy(true);setError('');try{await operation();await loadTab();if(tab==='overview')await refresh()}catch(reason){setError(reason instanceof Error?reason.message:'请求失败。')}finally{setBusy(false)}}
  const submitAuth=async(event:React.FormEvent)=>{event.preventDefault();setBusy(true);setError('');try{const body=authMode==='register'?{email,password,displayName}:{email,password};await apiClient.post(`/api/v1/auth/${authMode}` as `/api/v1/${string}`,body);await refresh()}catch(reason){setError(reason instanceof Error?reason.message:'身份验证失败。')}finally{setBusy(false)}}
  const createProject=()=>mutate(async()=>{await apiClient.post('/api/v1/projects',{name:newName});setNewName('')})
  const createCanvas=()=>mutate(async()=>{await apiClient.post(`${path}/canvases` as `/api/v1/${string}`,{})})
  const createWorkflow=()=>mutate(async()=>{await apiClient.post(`${path}/workflows/definitions` as `/api/v1/${string}`,{name:'New workflow',nodes:[],edges:[]})})
  const createAgentTask=()=>{const intent=taskIntent.trim();if(!intent)return;void mutate(async()=>{const result=await apiClient.post<{task:{id:string}}>(`${path}/tasks` as `/api/v1/${string}`,{intent});setTaskSelection(result.task.id);setTaskIntent('')})}
  const confirmAgentTask=async(taskId:string,revision:number)=>{try{await apiClient.post(`${path}/tasks/${encodeURIComponent(taskId)}/confirm` as `/api/v1/${string}`,{expectedRevision:revision});await loadTab();await loadAgentTask(taskId)}catch(reason){setError(reason instanceof Error?reason.message:'提交执行失败。')}}
  const controlAgentRun=(taskId:string,runId:string,action:'pause'|'resume'|'cancel')=>void mutate(async()=>{await apiClient.post(`${path}/runs/${encodeURIComponent(runId)}/control` as `/api/v1/${string}`,{action});await loadAgentTask(taskId)})
  const loadAgentTask=useCallback(async(taskId:string)=>{const epoch=requestEpoch.current;try{const [detail,invocations]=await Promise.all([apiClient.get<{task:Record<string,unknown>;plan:Record<string,unknown>|null;runs:Record<string,unknown>[];planDetail?:{goal:string;steps:{id:string;title:string;tool:string}[];runtimeMode:string}|null}>(`${path}/tasks/${encodeURIComponent(taskId)}` as `/api/v1/${string}`),apiClient.get<{invocations:Record<string,unknown>[]}>(`${path}/tasks/${encodeURIComponent(taskId)}/invocations` as `/api/v1/${string}`)]);if(epoch===requestEpoch.current)setTaskDetails(current=>({...current,[taskId]:{...detail,invocations:invocations.invocations}}))}catch(reason){setError(reason instanceof Error?reason.message:'读取任务失败。')}},[path])
  useEffect(()=>{if(tab!=='tasks'||!taskSelection)return;const timer=setInterval(()=>void loadAgentTask(taskSelection),1500);return()=>clearInterval(timer)},[tab,taskSelection,loadAgentTask])
  const saveWorkflow=(row:Record<string,unknown>)=>{if(row.kind!=='detail'||!['owner','editor'].includes(project?.role??''))return;const name=workflowNames[String(row.id)]?.trim();if(!name)return;void mutate(()=>apiClient.patch(`${path}/workflows/definitions/${encodeURIComponent(String(row.id))}` as `/api/v1/${string}`,{expectedRevision:row.revision,name}))}

  const updateProject=()=>{
    if(!project)return
    const current=data as {project?:Project;context?:{description:string;visualStyle:string;constraints:string[]}}|null
    if(!current?.context||!current.project)return
    const payload={expectedRevision:current.project.revision,name:newName.trim()||current.project.name,description:current.context.description,visualStyle:current.context.visualStyle,constraints:current.context.constraints}
    void mutate(()=>apiClient.patch(`${path}` as `/api/v1/${string}`,payload))
  }
  const openCanvas=async(id:string)=>{const epoch=requestEpoch.current;setBusy(true);setError('');try{const value=await apiClient.get<{document:CanvasDocument;objects:CanvasObject[]}>(`${path}/canvases/${encodeURIComponent(id)}` as `/api/v1/${string}`);if(epoch===requestEpoch.current)setCanvas(value)}catch(reason){if(epoch===requestEpoch.current)setError(reason instanceof Error?reason.message:'读取画布失败。')}finally{if(epoch===requestEpoch.current)setBusy(false)}}
  const addCanvasText=()=>{if(!canvas||!canvasText.trim())return;const object:CanvasObject={id:crypto.randomUUID(),projectId,documentId:canvas.document.id,kind:'text',position:{x:80+canvas.objects.length*28,y:80+canvas.objects.length*28},size:{width:320,height:120},content:{text:canvasText.trim()},references:[],source:{kind:'manual'},revision:1};void mutate(async()=>{await apiClient.patch(`${path}/canvases/${encodeURIComponent(canvas.document.id)}` as `/api/v1/${string}`,{expectedRevision:canvas.document.revision,upsert:[...canvas.objects,object],deleteIds:[]});const updated=await apiClient.get(`${path}/canvases/${encodeURIComponent(canvas.document.id)}` as `/api/v1/${string}`) as {document:CanvasDocument;objects:CanvasObject[]};setCanvas(updated);setCanvasText('')})}
  const openAsset=async(id:string)=>{setBusy(true);setError('');try{const value=await apiClient.get(`${path}/assets/${encodeURIComponent(id)}` as `/api/v1/${string}`) as {asset:AssetRecord;versions:AssetVersionRecord[]};setAssetData(value);setAssetName(value.asset.name);setAssetDescription(value.asset.description??'');setAssetTags((value.asset.tags??[]).join(', '));const linked=await Promise.all(value.versions.map(async version=>{const result=await apiClient.get<{materials:{snapshot:ServerMaterial}[]}>(`${path}/assets/${encodeURIComponent(id)}/versions/${encodeURIComponent(version.id)}/materials` as `/api/v1/${string}`);return [version.id,result.materials.map(item=>item.snapshot)] as const}));setAssetVersionMaterials(Object.fromEntries(linked))}catch(reason){setError(reason instanceof Error?reason.message:'读取资产失败。')}finally{setBusy(false)}}
  const saveAsset=()=>{if(!assetData)return;void mutate(async()=>{await apiClient.patch(`${path}/assets/${encodeURIComponent(assetData.asset.id)}` as `/api/v1/${string}`,{expectedRevision:assetData.asset.revision,name:assetName,description:assetDescription,tags:assetTags.split(',').map(tag=>tag.trim()).filter(Boolean)});await openAsset(assetData.asset.id)})}
  const toggleAssetTrash=()=>{if(!assetData)return;void mutate(async()=>{const route=`${path}/assets/${encodeURIComponent(assetData.asset.id)}${assetData.asset.deletedAt?'/restore':''}` as `/api/v1/${string}`;if(assetData.asset.deletedAt)await apiClient.post(route,{expectedRevision:assetData.asset.revision});else await apiClient.delete(route,{expectedRevision:assetData.asset.revision});await openAsset(assetData.asset.id)})}
  const sendFile=(url:string,file:File,headers:Record<string,string>)=>new Promise<void>((resolve,reject)=>{const request=new XMLHttpRequest();uploadRequest.current=request;request.open('PUT',url);for(const [key,value] of Object.entries(headers))request.setRequestHeader(key,value);request.upload.onprogress=event=>{if(event.lengthComputable)setUploadProgress(Math.round(event.loaded/event.total*100))};request.onload=()=>request.status>=200&&request.status<300?resolve():reject(new Error(`对象存储上传失败 (${request.status})`));request.onerror=()=>reject(new Error('网络中断，上传未完成。'));request.onabort=()=>reject(new Error('上传已取消。'));request.onloadend=()=>{uploadRequest.current=null};request.send(file)})
  const uploadMaterial=async()=>{if(!uploadFile)return;setBusy(true);setError('');setUploadProgress(0);try{let session: {uploadId:string;uploadUrl:string;headers:Record<string,string>};if(uploadId){try{await apiClient.post(`${path}/storage/uploads/${encodeURIComponent(uploadId)}/complete` as `/api/v1/${string}`,{});setUploadFile(null);setUploadId('');setUploadProgress(null);await loadTab();return}catch{const retry=await apiClient.post<{uploadUrl:string;headers:Record<string,string>}>(`${path}/storage/uploads/${encodeURIComponent(uploadId)}/retry` as `/api/v1/${string}`,{});session={...retry,uploadId}}}else session=await apiClient.post<{uploadId:string;uploadUrl:string;headers:Record<string,string>}>(`${path}/storage/uploads` as `/api/v1/${string}`,{fileName:uploadFile.name,mediaType:uploadFile.type,sizeBytes:uploadFile.size});setUploadId(session.uploadId);await sendFile(session.uploadUrl,uploadFile,session.headers);await apiClient.post(`${path}/storage/uploads/${encodeURIComponent(session.uploadId)}/complete` as `/api/v1/${string}`,{});setUploadFile(null);setUploadId('');setUploadProgress(null);await loadTab()}catch(reason){setError(reason instanceof Error?reason.message:'上传失败，可保留文件后重试。')}finally{setBusy(false)}}
  const cancelUpload=async()=>{uploadRequest.current?.abort();if(uploadId)try{await apiClient.delete(`${path}/storage/uploads/${encodeURIComponent(uploadId)}` as `/api/v1/${string}`,{})}catch{setError('取消请求未完成，可从未完成上传列表重试。')}setUploadId('');setUploadFile(null);setUploadProgress(null);await loadTab()}
  const cleanupUpload=(id:string)=>void mutate(()=>apiClient.post(`${path}/storage/uploads/${encodeURIComponent(id)}/cleanup` as `/api/v1/${string}`,{}))
  const openMaterial=(material:ServerMaterial)=>{void (async()=>{setError('');try{const result=await apiClient.get<{url:string}>(`${path}/storage/materials/${encodeURIComponent(material.materialId)}/preview` as `/api/v1/${string}`);setPreview({url:result.url,material})}catch(reason){setError(reason instanceof Error?reason.message:'无法预览此文件。')}})()}
  const downloadMaterial=(material:ServerMaterial)=>{void (async()=>{setError('');try{const result=await apiClient.get<{url:string}>(`${path}/storage/materials/${encodeURIComponent(material.materialId)}/download` as `/api/v1/${string}`);window.open(result.url,'_blank','noopener,noreferrer')}catch(reason){setError(reason instanceof Error?reason.message:'下载链接获取失败。')}})()}
  const deleteMaterial=(material:ServerMaterial)=>{if(!window.confirm(`删除「${material.originalFileName}」？已关联到 AssetVersion 的文件不能删除。`))return;void mutate(()=>apiClient.delete(`${path}/storage/materials/${encodeURIComponent(material.materialId)}` as `/api/v1/${string}`,{}))}
  const linkMaterialToVersion=(versionId:string)=>{if(!assetData)return;const materialId=selectedVersionMaterial[versionId];if(!materialId)return;void mutate(async()=>{await apiClient.post(`${path}/assets/${encodeURIComponent(assetData.asset.id)}/versions/${encodeURIComponent(versionId)}/materials` as `/api/v1/${string}`,{materialId});await openAsset(assetData.asset.id)})}
  const confirmPromotion=async(executionId:string,outputId:string)=>{
    const state=promotionStateRef.current[outputId]
    if(state?.status!=='confirming'||state.checking)return
    setPromotionState(outputId,{status:'confirming',checking:true})
    try{
      const {assetId}=await apiClient.get<{assetId:string|null}>(outputPromotionPath(path,executionId,outputId))
      setPromotionState(outputId,assetId?{status:'succeeded',assetId}:{status:'confirming',checking:false})
    }catch{setPromotionState(outputId,{status:'confirming',checking:false})}
  }
  const promoteOutput=async(executionId:string,outputId:string)=>{
    const name=promotionNames[outputId]?.trim()
    if(!name)return
    const route=outputPromotionPath(path,executionId,outputId)
    const current=promotionStateRef.current[outputId]
    if(current&&current.status!=='failed')return
    setPromotionState(outputId,{status:'submitting'})
    try{
      const saved=await apiClient.post<{asset:{id:string}}>(route,{outputId,name},undefined,{timeoutMs:60_000})
      if(!saved?.asset?.id)throw new Error('Missing asset identity')
      setPromotionState(outputId,{status:'succeeded',assetId:saved.asset.id})
    }catch(reason){
      if(reason instanceof ApiClientError&&reason.status>0&&!['INVALID_RESPONSE','HTTP_ERROR','INTERNAL_ERROR','INTERNAL','UNAVAILABLE'].includes(reason.code)&&![502,504].includes(reason.status)){
        setPromotionState(outputId,{status:'failed',message:promotionFailureMessages[reason.code]??`${reason.message}（${reason.code}）`})
      }else{
        setPromotionState(outputId,{status:'confirming',checking:false})
        void confirmPromotion(executionId,outputId)
      }
    }
  }
  const renderWorkflowPromotions=()=>{const executions=((data as {executions?:Record<string,unknown>[]}|null)?.executions??[]);return <section className="server-card server-output-promotion"><div className="server-card-head"><h3>已提交的 Workflow 输出</h3></div>{executions.length===0?<p className="server-note">暂无 Workflow Run。</p>:executions.map(execution=><details key={JSON.stringify([user?.id,path,execution.id])}><summary><strong>{String(execution.id).slice(0,12)}</strong><span>{String(execution.status)}</span></summary><WorkflowOutputRows executionId={String(execution.id)} path={path} userId={user?.id??''} names={promotionNames} setNames={setPromotionNames} states={promotionStates} onPromote={promoteOutput} onConfirm={confirmPromotion} onOpenAsset={id=>{setTab('assets');void openAsset(id)}}/></details>)}</section>}
  const renderData=()=>{
    if(tab==='exports')return null
    if(busy)return <div className="server-empty" role="status">正在读取服务端数据…</div>
    if(!data)return <div className="server-empty">此项目暂无记录。</div>
    const collection=(data as Record<string,unknown>)[({canvas:'canvases',assets:'assets',tasks:'tasks',workflows:'definitions',reviews:'reviews',exports:'exports'} as Record<string,string>)[tab]]
    if(!Array.isArray(collection))return <pre className="server-json">{JSON.stringify(data,null,2)}</pre>
    if(!collection.length)return <div className="server-empty">此项目暂无记录。</div>
    return <div className="server-records">{collection.map((item,index)=>{const row=item as Record<string,unknown>;const title=String(row.name??row.id??row.status??`记录 ${index+1}`);return <details className="server-record" key={String(row.id??index)}><summary><strong>{title}</strong><span>{String(row.status??row.role??`rev ${row.revision??'—'}`)}</span></summary>{tab==='canvas'?<div className="server-canvas-actions"><p>revision {String(row.revision??'—')} · {Array.isArray(row.objectIds)?row.objectIds.length:0} objects</p><Button className="ui-button" onClick={()=>void openCanvas(String(row.id))}>打开画布</Button></div>:tab==='assets'?<div className="server-canvas-actions"><p>{String(row.type??'Asset')} · revision {String(row.revision??'—')}</p><Button className="ui-button" onClick={()=>void openAsset(String(row.id))}>查看资产</Button></div>:tab==='workflows'?row.kind!=='detail'?<p className="server-workflow-summary">只读摘要 · Revision {String(row.revision)}</p>:<div className="server-workflow-edit"><label>Definition 名称<input value={workflowNames[String(row.id)]??String(row.name??'')} onChange={event=>setWorkflowNames(current=>({...current,[String(row.id)]:event.target.value}))} disabled={!['owner','editor'].includes(project?.role??'')}/></label>{['owner','editor'].includes(project?.role??'')&&<Button className="ui-button" onClick={()=>saveWorkflow(row)}>保存名称</Button>}<pre>{JSON.stringify({revision:row.revision,nodes:row.nodes,edges:row.edges},null,2)}</pre></div>:<pre>{JSON.stringify(row,null,2)}</pre>}</details>})}</div>
  }
  const renderAgentTasks=()=>{
    const rows=((data as {tasks?:Record<string,unknown>[]} | null)?.tasks??[])
    return <div className="server-agent-tasks">
      {['owner','editor'].includes(project?.role??'')&&<form className="server-card server-task-create" onSubmit={event=>{event.preventDefault();createAgentTask()}}><label>任务目标<textarea aria-label="任务目标" value={taskIntent} onChange={event=>setTaskIntent(event.target.value)} maxLength={12000} required placeholder="描述要完成的项目工作"/></label><div className="server-task-actions"><label>规划模式<select aria-label="规划模式" value={taskMode} onChange={event=>setTaskMode(event.target.value as 'mock'|'tokenbox')}><option value="mock">Mock</option><option value="tokenbox">TokenBox</option></select></label><Button className="ui-button primary" disabled={busy||!taskIntent.trim()}>创建任务</Button></div></form>}
      {!rows.length?<div className="server-empty">暂无任务</div>:rows.map((row,index)=>{const id=String(row.id),detail=taskDetails[id],plan=detail?.plan,revision=Number(plan?.revision??0),status=String(plan?.status??'draft'),latestRunId=String((detail?.task.latestRunId as string|undefined)??''),latestRun=detail?.runs.find(run=>run.id===latestRunId),runState=String(latestRun?.status??''),elapsed=latestRun?formatRunElapsed(latestRun):null,unresolved=detail?.invocations.some(invocation=>['pending','outcome_unknown'].includes(String(invocation.status)))??false;return <details className="server-record" key={id} open={taskSelection===id} onToggle={event=>{if((event.currentTarget as HTMLDetailsElement).open){setTaskSelection(id);if(!taskDetails[id])void loadAgentTask(id)}}}><summary><strong>{String(row.intent??`任务 ${index+1}`)}</strong><span>{unresolved?'outcome_unknown':runState||status}</span></summary><div className="server-agent-task-detail"><p>{id}</p>{unresolved&&<p role="status">模型或工具调用结果待核对，系统不会自动重放。</p>}{detail?.planDetail&&<><p>{detail.planDetail.goal} · {detail.planDetail.runtimeMode}</p><ol>{detail.planDetail.steps.map(step=><li key={step.id}>{step.title} <code>{step.tool}</code></li>)}</ol></>}{detail?.plan?.status==='draft'&&!unresolved&&['owner','editor'].includes(project?.role??'')&&<Button className="ui-button" disabled={busy} onClick={()=>void mutate(async()=>{await apiClient.post(`${path}/tasks/${encodeURIComponent(id)}/plan` as `/api/v1/${string}`,{runtimeMode:taskMode});await loadAgentTask(id)})}>生成计划</Button>}{detail?.plan?.status==='awaiting_confirmation'&&!unresolved&&['owner','editor'].includes(project?.role??'')&&<Button className="ui-button primary" disabled={busy} onClick={()=>void confirmAgentTask(id,revision)}>确认并执行</Button>}{latestRun&&<Button className="ui-button" onClick={()=>void loadAgentTask(id)}>刷新执行状态</Button>}{latestRun&&['owner','editor'].includes(project?.role??'')&&['pending','running'].includes(runState)&&<><Button className="ui-button" onClick={()=>controlAgentRun(id,latestRunId,'pause')}>暂停</Button><Button className="ui-button danger" onClick={()=>controlAgentRun(id,latestRunId,'cancel')}>取消</Button></>}{latestRun&&['owner','editor'].includes(project?.role??'')&&runState==='paused'&&!unresolved&&<Button className="ui-button" onClick={()=>controlAgentRun(id,latestRunId,'resume')}>继续</Button>}{elapsed&&<p className="server-agent-elapsed">执行耗时 · {elapsed}</p>}{latestRun&&Array.isArray(latestRun.steps)&&<ol>{(latestRun.steps as {id:string;title:string;status:string}[]).map(step=><li key={step.id}>{step.title} · {step.status}</li>)}</ol>}{detail?.invocations.length>0&&<details><summary>Invocation ({detail.invocations.length})</summary>{detail.invocations.map(invocation=>{const output=invocation.output as {kind?:string;assetId?:string}|undefined;return <div className="server-agent-invocation" key={String(invocation.id)}><p>{String(invocation.name)} · {String(invocation.status)}{invocation.provider?` · ${String(invocation.provider)}`:''}</p>{invocation.status==='succeeded'&&output?.kind==='asset_version'&&output.assetId&&<Button className="ui-button" onClick={()=>{setTab('assets');void openAsset(output.assetId!)}}>查看生成资产</Button>}</div>})}</details>}</div></details>})}
    </div>
  }
  if(user&&tab==='members')return <><div className="server-members-back"><Button className="ui-button" onClick={()=>{setTab('overview');void refresh()}}><ArrowLeft size={15}/>项目</Button><Button className="ui-button" onClick={()=>location.href='/?mode=local'}>Local Mode</Button></div><MembershipWorkspace/></>
  if(!user)return <main className="server-auth-shell"><section className="server-auth-card"><a className="server-brand" href="/?mode=local"><img src="/assets/forge-mark.svg" alt=""/>FORGE AI <span>SERVER</span></a><h1>{authMode==='login'?'登录云端工作区':'创建账号'}</h1><form onSubmit={submitAuth} className="server-form"><label>邮箱<input type="email" autoComplete="email" value={email} onChange={event=>setEmail(event.target.value)} required/></label>{authMode==='register'&&<label>显示名称<input autoComplete="name" value={displayName} onChange={event=>setDisplayName(event.target.value)} required/></label>}<label>密码<input type="password" autoComplete={authMode==='login'?'current-password':'new-password'} value={password} onChange={event=>setPassword(event.target.value)} minLength={authMode==='register'?12:1} required/></label>{error&&<p className="server-error" role="alert">{error}</p>}<Button disabled={busy} className="ui-button primary">{busy?'请稍候…':authMode==='login'?'登录':'注册'}</Button></form><button className="server-text-button" onClick={()=>{setError('');setAuthMode(authMode==='login'?'register':'login')}}>{authMode==='login'?'创建新账号':'已有账号？登录'}</button><a className="server-local-link" href="/?mode=local"><ArrowLeft size={14}/>返回 Local Mode</a></section></main>
  return <main className="server-shell"><aside className="server-sidebar"><a className="server-brand" href="/?mode=local"><img src="/assets/forge-mark.svg" alt=""/>FORGE AI <span>SERVER</span></a><div className="server-mode-indicator"><Cloud size={15}/>Server Mode</div><label className="server-project-picker">项目<select aria-label="选择项目" value={projectId} onChange={event=>{setProjectId(event.target.value);setTab('overview');setData(null);setCanvas(null);setAssetData(null);setWorkflowNames({})}}>{projects.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>{project&&<div className="server-role">{labelRole(project.role)}</div>}<nav className="server-nav" aria-label="项目模块">{tabs.filter(item=>item.id!=='members').map(({id,label,icon:Icon})=><button key={id} className={tab===id?'active':''} onClick={()=>setTab(id)}><Icon size={16}/>{label}</button>)}</nav><button className="server-switch" onClick={()=>location.href='/?mode=local'}><ArrowLeft size={15}/>Local Mode</button></aside>
    <section className="server-main"><header className="server-top"><div><h1>{project?.name??'项目'}</h1><span>{user.email}</span></div><div className="server-actions"><Button className="ui-button" onClick={()=>void refresh()} aria-label="刷新"><RefreshCw size={15}/></Button><Button className="ui-button" onClick={()=>{requestEpoch.current++;setData(null);setCanvas(null);setTaskDetails({});setWorkflowNames({});void apiClient.post('/api/v1/auth/logout',{}).then(()=>refresh())}}><LogOut size={15}/>退出</Button></div></header>
    {!projects.length?<div className="server-card server-create-project"><h2>创建云端项目</h2><form onSubmit={event=>{event.preventDefault();void createProject()}}><input aria-label="项目名称" placeholder="项目名称" value={newName} onChange={event=>setNewName(event.target.value)} required/><Button className="ui-button primary" disabled={busy}><Plus size={15}/>创建</Button></form></div>:<><div className="server-tabbar" role="tablist">{tabs.map(item=><button role="tab" aria-selected={tab===item.id} className={tab===item.id?'active':''} key={item.id} onClick={()=>{setTab(item.id);if(item.id!=='canvas')setCanvas(null);if(item.id!=='assets')setAssetData(null)}}>{item.label}</button>)}</div>{error&&<div className="server-error" role="alert">{error}</div>}{tab==='overview'?<div className="server-overview"><div className="server-card"><div className="server-card-head"><h2>项目设置</h2><span>rev {String((data as {project?:Project}|null)?.project?.revision??project?.revision??'—')}</span></div><label>名称<input value={newName||project?.name||''} onChange={event=>setNewName(event.target.value)} disabled={!['owner','admin'].includes(project?.role??'')}/></label>{['owner','admin'].includes(project?.role??'')&&<Button className="ui-button primary" onClick={updateProject} disabled={busy||!data}>保存设置</Button>}</div><div className="server-card"><h2>Server Mode</h2><p>当前项目、成员与资源由 PostgreSQL 服务端提供。</p><Button className="ui-button" onClick={()=>setTab('canvas')}><Boxes size={15}/>打开画布</Button></div></div>:tab==='members'?<div className="server-card"><h2>项目成员</h2><p>成员管理由 C2 Session 与 Membership API 提供。</p></div>:<><div className="server-section-head"><h2>{tabs.find(item=>item.id===tab)?.label}</h2><div>{tab==='canvas'&&['owner','editor'].includes(project?.role??'')&&<Button className="ui-button primary" onClick={createCanvas}><Plus size={15}/>新建画布</Button>}{tab==='workflows'&&['owner','editor'].includes(project?.role??'')&&<Button className="ui-button primary" onClick={createWorkflow}><Plus size={15}/>新建 Definition</Button>}</div></div>{tab==='tasks'?renderAgentTasks():renderData()}{tab==='workflows'&&renderWorkflowPromotions()}{tab==='assets'&&<section className="server-storage"><div className="server-storage-head"><h3>项目素材</h3>{['owner','editor'].includes(project?.role??'')&&<label className="server-file-picker"><Upload size={15}/>选择文件<input type="file" accept=".png,.jpg,.jpeg,.webp,.svg,.psd,.glb,.gltf,.fbx,.obj,.mp3,.wav,.ogg,.mp4,.mov,.zip,.json,.txt" onChange={event=>{const file=event.target.files?.[0]??null;setUploadFile(file);setUploadId(file?uploads.find(item=>item.original_file_name===file.name&&Number(item.declared_size_bytes)===file.size)?.id??'':'')}}/></label>}</div>{uploadFile&&<div className="server-upload-row"><span>{uploadFile.name} · {(uploadFile.size/1024/1024).toFixed(2)} MB</span>{uploadProgress!==null&&<progress value={uploadProgress} max={100} aria-label="上传进度"/>}<Button className="ui-button primary" disabled={busy} onClick={()=>void uploadMaterial()}>{uploadId?'继续上传':'上传'}</Button><Button className="ui-button" disabled={busy} onClick={()=>void cancelUpload()}>取消</Button></div>}{uploads.length>0&&<div className="server-pending-uploads" aria-live="polite"><strong>未完成上传</strong>{uploads.map(item=><div key={item.id}><span>{item.original_file_name} · {item.status}</span>{['completed','cancelled','expired'].includes(item.status)?<Button className="ui-button" disabled={busy} onClick={()=>cleanupUpload(item.id)}>清理临时对象</Button>:<><Button className="ui-button" disabled={busy} onClick={()=>{setUploadId(item.id);setUploadFile(null);void apiClient.post(`${path}/storage/uploads/${encodeURIComponent(item.id)}/complete` as `/api/v1/${string}`,{}).then(()=>loadTab()).catch(reason=>setError(reason instanceof Error?reason.message:'请重新选择原文件后重试。'))}}>检查并完成</Button><Button className="ui-button" disabled={busy} onClick={()=>{setUploadId(item.id);void cancelUpload()}}>取消</Button></>}</div>)}</div>}{materials.length===0?<div className="server-empty">暂无云端素材</div>:<div className="server-material-list">{materials.map(material=><article className="server-material-row" key={material.materialId}><div className="server-material-meta"><strong title={material.originalFileName}>{material.originalFileName}</strong><span>{material.mediaType} · {(material.sizeBytes/1024/1024).toFixed(2)} MB · {new Date(material.createdAt).toLocaleDateString()}</span></div><div className="server-material-actions"><Button className="ui-button" aria-label={`预览 ${material.originalFileName}`} onClick={()=>openMaterial(material)}><Eye size={14}/></Button><Button className="ui-button" aria-label={`下载 ${material.originalFileName}`} onClick={()=>downloadMaterial(material)}><Download size={14}/></Button>{['owner','editor'].includes(project?.role??'')&&<Button className="ui-button danger" aria-label={`删除 ${material.originalFileName}`} onClick={()=>deleteMaterial(material)}><Trash2 size={14}/></Button>}</div></article>)}</div>}{preview&&<div className="server-material-preview"><div className="server-card-head"><strong>{preview.material.originalFileName}</strong><Button className="ui-button" onClick={()=>setPreview(null)}>关闭</Button></div>{preview.material.mediaType.startsWith('image/')&&preview.material.mediaType!=='image/svg+xml'?<img src={preview.url} alt={preview.material.originalFileName}/>:preview.material.mediaType.startsWith('audio/')?<audio controls src={preview.url}/>:preview.material.mediaType.startsWith('video/')?<video controls src={preview.url}/>:<p>此文件类型通过短时链接下载。</p>}</div>}</section>}{tab==='canvas'&&canvas&&<div className="server-card server-canvas-editor"><div className="server-card-head"><h3>画布文本对象</h3><span>revision {canvas.document.revision}</span></div><ServerConnectionCanvas key={`${user.id}:${projectId}:${canvas.document.id}:${authEpoch}`} data={canvas} actorId={user.id} authEpoch={authEpoch} canEdit={['owner','editor'].includes(project?.role??'')} onSaved={()=>openCanvas(canvas.document.id)}/><CanvasBindings key={`${projectId}:${canvas.document.id}:${authEpoch}`} projectId={projectId} canvasId={canvas.document.id} revision={canvas.document.revision} objects={canvas.objects} canEdit={['owner','editor'].includes(project?.role??'')} onSaved={()=>openCanvas(canvas.document.id)}/>{['owner','editor'].includes(project?.role??'')&&<form onSubmit={event=>{event.preventDefault();addCanvasText()}}><textarea aria-label="文本对象内容" value={canvasText} onChange={event=>setCanvasText(event.target.value)} required/><Button className="ui-button primary" disabled={busy||!canvasText.trim()}><Plus size={15}/>添加文本</Button></form>}</div>}{tab==='assets'&&assetData&&<div className="server-card server-canvas-editor"><div className="server-card-head"><h3>{assetData.asset.name}</h3><span>revision {assetData.asset.revision}{assetData.asset.deletedAt?' · 已删除':''}</span></div><form onSubmit={event=>{event.preventDefault();saveAsset()}}><label>名称<input value={assetName} onChange={event=>setAssetName(event.target.value)} disabled={!['owner','editor'].includes(project?.role??'')||!!assetData.asset.deletedAt}/></label><label>描述<textarea value={assetDescription} onChange={event=>setAssetDescription(event.target.value)} disabled={!['owner','editor'].includes(project?.role??'')||!!assetData.asset.deletedAt}/></label><label>标签<input value={assetTags} onChange={event=>setAssetTags(event.target.value)} disabled={!['owner','editor'].includes(project?.role??'')||!!assetData.asset.deletedAt}/></label>{['owner','editor'].includes(project?.role??'')&&<div className="server-actions"><Button className="ui-button primary" disabled={busy||!!assetData.asset.deletedAt}>保存元数据</Button><Button type="button" className="ui-button" disabled={busy} onClick={toggleAssetTrash}>{assetData.asset.deletedAt?'恢复':'移入垃圾箱'}</Button></div>}</form><details className="server-version-materials"><summary>版本与素材 ({assetData.versions.length})</summary>{assetData.versions.map(version=><section key={version.id}><div><strong>v{version.versionNumber}</strong><span>{version.id}</span></div>{assetVersionMaterials[version.id]?.map(material=><p key={material.materialId}>{material.originalFileName} · {material.mediaType}</p>)}{['owner','editor'].includes(project?.role??'')&&<div className="server-version-link"><select aria-label={`为版本 v${version.versionNumber} 选择素材`} value={selectedVersionMaterial[version.id]??''} onChange={event=>setSelectedVersionMaterial(current=>({...current,[version.id]:event.target.value}))}><option value="">选择项目素材</option>{materials.filter(material=>material.storageState==='verified'||material.storageState==='referenced').map(material=><option key={material.materialId} value={material.materialId}>{material.originalFileName}</option>)}</select><Button className="ui-button" disabled={busy||!selectedVersionMaterial[version.id]} onClick={()=>linkMaterialToVersion(version.id)}>关联</Button></div>}</section>)}</details></div>}{tab==='exports'&&<TextExportPanel key={`${user.id}:${projectId}:${authEpoch}`} path={path} canExport={['owner','editor'].includes(project?.role??'')} records={(data as {exports?:TextExportRecord[]}|null)?.exports??[]} onSaved={loadTab}/>}{tab==='workflows'&&<p className="server-note">服务端 Workflow 执行 Runtime 尚未开放。</p>}</>}</>}</section></main>
}

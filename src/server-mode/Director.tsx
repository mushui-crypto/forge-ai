import {assetSkills, directSkillLabel, isCharacterDirection, type DirectSkillRequest} from '@/agent/direct-asset-skill'
import { DirectorDeliveryImage } from './DirectorDeliveryImage'
import { fallbackReplySuggestedActions,readSuggestedActions,type DirectorSuggestedAction } from '@/agent/suggested-actions'
import {DangerConfirmation, type DangerAction} from '@/components/ui/danger-confirmation'
import { ArtifactReader, type ArtifactContent } from '@/components/artifact/ArtifactReader'
import { DirectorReply } from '@/components/artifact/DirectorReply'
import { ArtifactCard } from '@/components/artifact/ArtifactCard'
import { readArtifactMetadata, type ArtifactMessageReference } from '@/agent/artifact'
import { DirectorElapsed, DirectorProgress, directorPhase, type DirectorEvent } from './DirectorProgress'
import { GenerationSpinner } from '@/components/ui/generation-spinner'
import { notifyCanvasGenerationsChanged, type CanvasOutputRequest } from '@/infrastructure/repository/canvas-generation'
import {useTypewriterText} from './useTypewriterText'
import { ArrowUpRight, Copy, Check, FilePlus2, FolderSync, Quote, Maximize2, ArrowRight, History, Pause, Pencil, Play, Plus, Square, Trash2 } from 'lucide-react'
import { Popover, Tooltip } from 'radix-ui'
import type { DirectorCanvasActions } from '@/components/canvas/CanvasWorkspace'
import { AgentComposer, type AgentRunControls, type AgentTaskOptions, type ComposerOptions, type ReferencedObject } from '@/components/canvas/AgentComposer'
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type RefObject } from 'react'
import { apiClient, ApiClientError } from '@/api/client'
import { Button } from '@/components/ui/button'
import type { WorkspaceProject } from './CreationHome'
import { extractProjectContextSummary, parseProjectContextProposal, parseProjectContextProposalResolution, requestedProjectContextProposalAction, type ProjectContextChange, type ProjectContextProposalResolution } from '@/agent/project-context-proposal'
import { isProductionPlanConfirmationReply, resolveConfirmationPlanId, type ProductionPlanResult } from './director-reply-actions'
import { SequenceFramePanel } from './SequenceFramePanel'
import { routeCanvasExperience, type CanvasExperience } from '@/game/playable-world'
import type { GameParadigm } from '@/game/paradigms'

export type DirectorTarget={projectId:string;conversationId:string;canvasId:string}
export function directorExperienceForParadigm(paradigm?:Pick<GameParadigm,'engineShape'>):CanvasExperience{return paradigm?routeCanvasExperience(paradigm):'playable-world'}
function inferCanvasExperience(paradigmId?:string,title?:string):CanvasExperience{const standalone=/avg|文字|3d|三维|节奏|叙事|卡牌/i;return paradigmId&&standalone.test(paradigmId)||title&&standalone.test(title)?'standalone-preview':'playable-world'}
type Conversation=Omit<DirectorTarget,'conversationId'>&{id:string;title:string;lastMessageAt:string}
type Message={id:string;role:'user'|'assistant';kind:string;content:string;runId?:string|null;artifact?:unknown;suggestedActions?:DirectorSuggestedAction[]|null}
type Delivery={id:string;kind:'text'|'image'|'asset-version'|'asset-candidate';name:string|null;materialId?:string|null;width?:number|null;height?:number|null;version?:number|null;canvasObjectId?:string|null}
function deliveryReference(delivery?:Delivery,previewUrl?:string):ReferencedObject|undefined{
  if(!delivery?.materialId||delivery.kind==='text')return
  // Asset deliveries locate the group, while only an image layer can be the reference object.
  return {kind:'image',source:'reply',name:delivery.name??'画布图片',id:delivery.kind==='image'?delivery.canvasObjectId??undefined:undefined,materialId:delivery.materialId,previewUrl}
}
type Run={directSkill?:(Pick<DirectSkillRequest,'skill'|'sourceName'>&{label:string})|null;conversionSourceId?:string;productionPlanResult?:ProductionPlanResult|null;continueFrom?:string|null;failureReason?:string|null;deliveries?:Delivery[];workflowFailure?:'partial'|'failed'|null;recovery?:{actions:string[];reason:string};id:string;messageId:string;status:string;jobState:string;controlRequested:string|null;startedAt?:string|null;completedAt?:string|null;configurationError?:string|null;steps:{id:string;title:string;status:string}[]}
type Usage={inputTokens?:number|null;outputTokens?:number|null;totalTokens?:number|null}
type Invocation={intent?:string|null;id:string;runId:string;model:string|null;usage:Usage|null;status:string;name:string}
type Detail={convertedPlans?:Record<string,string>;conversation:Conversation;messages:Message[];runs:Run[];invocations:Invocation[];progress?:{version:1;runs:{runId:string;preview:string|null;partial?:string|null;previewUpdatedAt?:string|null;events:DirectorEvent[]}[]}}
type Submission=AgentTaskOptions&{
  canvasExperience?: CanvasExperience;
  paradigmId?: string;preserveDraft?:boolean;productionTask?:import('@/production/domain').PlanTaskReference;projectId:string;conversationId?:string;canvasId?:string;prompt?:string;directSkill?:DirectSkillRequest;contextObjectId?:string;quotedReplyId?:string;output?:CanvasOutputRequest;key:string}
const path=(projectId:string)=>`/api/v1/projects/${encodeURIComponent(projectId)}` as const
const target=(row:Conversation):DirectorTarget=>({projectId:row.projectId,conversationId:row.id,canvasId:row.canvasId})

const failureReasons:Record<string,string>={
  user_cancelled:'用户已取消本次生成。',worker_interrupted:'执行 Worker 已中断。',
  stream_timeout:'达到本次生成的总时限。', stream_idle_timeout:'等待下一段正文超时。',
  response_headers_timeout:'等待模型服务响应超时。', first_content_timeout:'等待首段正文超时。',
  output_length_cutoff:'已达到模型的输出长度上限。', missing_stream_terminator:'模型服务提前结束了响应。',
  stream_interrupted:'模型响应连接中断。', LEASE_LOST:'执行 Worker 已中断。', final_body_limit:'正文已达到长度上限。',
}

function isProductionBrief(text:string,artifact:ReturnType<typeof readArtifactMetadata>,intent?:string|null){
  if(text.trim().length<120||intent&&['answer','discussion','clarification','unsupported','image_analysis'].includes(intent))return false
  const structured=/^\s*(?:#{1,6} |第.{1,8}[章节]|[-*] |\d+[.)、] |\|)/m.test(text)
  if(!structured)return false
  if(artifact?.type==='design'||artifact?.type==='production')return true
  const productionSections=[
    /核心玩法|核心循环|gameplay|core loop/i,
    /美术需求|资产清单|制作任务|实现步骤|制作流程|art direction|asset list|implementation steps/i,
    /验收|里程碑|交付|milestone|deliverable/i,
  ].filter(pattern=>pattern.test(text)).length
  const namedPlan=/(游戏策划|制作规划|制作方案|游戏设计文档|game design document|production plan)/i.test(text)
  return productionSections>0&&(namedPlan||productionSections>=2&&(Boolean(artifact)||/^#{1,6} .+/m.test(text)))
}

function validId(value:unknown):value is string{
  return typeof value==='string'&&value.length>0&&value.length<=160
}

const directorStorageKey=(kind:string,userId:string,scope?:string)=>
  `forge-director-${kind}:${userId}${scope?`:${scope}`:''}`

export function submissionText(submission:Submission){
  return submission.directSkill?directSkillLabel(submission.directSkill):submission.prompt??''
}

export function readDirectorSubmission(userId:string,scope?:string):Submission|null{
  try{
    const raw=sessionStorage.getItem(directorStorageKey('submit',userId,scope))
    const value=raw?JSON.parse(raw):null
    if(!value||value.preserveDraft!==undefined&&typeof value.preserveDraft!=='boolean'||!validId(value.projectId)||!validId(value.key)
      ||value.canvasId!==undefined&&!validId(value.canvasId)||value.conversationId!==undefined&&!validId(value.conversationId))return null
    if(value.directSkill!==undefined){
      const skill=value.directSkill
      if(!skill||!assetSkills.includes(skill.skill)||skill.direction!==undefined&&!isCharacterDirection(skill.direction)||value.prompt!==undefined)return null
    }else if(typeof value.prompt!=='string'||!value.prompt.trim()||value.prompt.length>12000)return null
    return value
  }catch{return null}
}

export function clearDirectorSubmission(userId:string,scope?:string){
  try{sessionStorage.removeItem(directorStorageKey('submit',userId,scope))}catch{/* storage unavailable */}
}

export async function submitDirector(userId:string,input:Omit<Submission,'key'>,scope?:string){
  const previous=readDirectorSubmission(userId,scope)
  if(previous&&(JSON.stringify(previous.directSkill)!==JSON.stringify(input.directSkill)||JSON.stringify(previous.productionTask)!==JSON.stringify(input.productionTask)||previous.projectId!==input.projectId||previous.conversationId!==input.conversationId||previous.canvasId!==input.canvasId||previous.prompt!==input.prompt||previous.generationType!==input.generationType||previous.modelId!==input.modelId||previous.aspectRatio!==input.aspectRatio||previous.imageSize!==input.imageSize||previous.referenceObjectId!==input.referenceObjectId||previous.referenceMaterialId!==input.referenceMaterialId||previous.contextObjectId!==input.contextObjectId||previous.quotedReplyId!==input.quotedReplyId||previous.productionSource!==input.productionSource||JSON.stringify(previous.output)!==JSON.stringify(input.output)||(previous.imageCount??1)!==(input.imageCount??1)))
    throw new Error('有一条消息结果待确认，请先重试该消息。')
  const submission=previous??{...input,key:crypto.randomUUID()}
  const storageKey=directorStorageKey('submit',userId,scope)
  sessionStorage.setItem(storageKey,JSON.stringify(submission))
  try{
    const prefix=`${path(input.projectId)}/conversations` as const
    const route=input.conversationId?`${prefix}/${encodeURIComponent(input.conversationId)}/messages` as const:prefix
    const result=await apiClient.post<DirectorTarget & {runId:string}>(route,{directSkill:input.directSkill,prompt:input.prompt,productionTask:input.productionTask,productionSource:input.productionSource,canvasId:input.canvasId,imageCount:input.imageCount,generationType:input.generationType,modelId:input.modelId,aspectRatio:input.aspectRatio,imageSize:input.imageSize,referenceObjectId:input.referenceObjectId,referenceMaterialId:input.referenceMaterialId,contextObjectId:input.contextObjectId,quotedReplyId:input.quotedReplyId,output:input.output,canvasExperience:input.canvasExperience,paradigmId:input.paradigmId},submission.key)
    // Retain the acknowledged result until the destination has been persisted.
    rememberDirectorTarget(userId,result,scope)
    clearDirectorSubmission(userId,scope)
    notifyCanvasGenerationsChanged(result.projectId,result.canvasId)
    justSubmitted.add(result)
    return result
  }catch(error){
    if(error instanceof ApiClientError&&[401,403,404,409,422].includes(error.status))clearDirectorSubmission(userId,scope)
    throw error
  }
}

export function rememberDirectorTarget(userId:string,target:DirectorTarget,scope?:string){
  sessionStorage.setItem(directorStorageKey('target',userId,scope),JSON.stringify(target))
}

export function resumeDirectorTarget(userId:string,scope?:string):DirectorTarget|null{
  try{
    const value=sessionStorage.getItem(directorStorageKey('target',userId,scope))
    const target=value?JSON.parse(value):null
    return target&&validId(target.projectId)&&validId(target.canvasId)&&validId(target.conversationId)?target:null
  }catch{return null}
}

export function clearDirectorTarget(userId:string,scope?:string){
  try{sessionStorage.removeItem(directorStorageKey('target',userId,scope))}catch{/* storage unavailable */}
}


export function DirectorHistory({projects,onOpen,onNew,refreshKey,activeId,compact=false,canManage=false,canDelete,onChanged}:{
  projects:WorkspaceProject[];onOpen:(target:DirectorTarget)=>void;onNew?:()=>void;refreshKey:number;activeId?:string;compact?:boolean;canManage?:boolean;canDelete?:(id:string)=>boolean;onChanged?:(id:string,deleted:boolean)=>void
}){
  const [entries,setEntries]=useState<Conversation[]>([]),[status,setStatus]=useState('')
  const [open,setOpen]=useState(false)
  useEffect(()=>{
    const signal=new AbortController()
    Promise.allSettled(projects.map(async project=>{
      const entries:Conversation[]=[]
      let cursor:string|null=null
      do{
        const route=`${path(project.id)}/conversations${cursor?`?cursor=${encodeURIComponent(cursor)}`:''}` as const
        const page:{conversations:Conversation[];nextCursor:string|null}=await apiClient.get(route,signal.signal)
        entries.push(...page.conversations)
        cursor=page.nextCursor
      }while(cursor)
      return entries
    })).then(results=>{
      if(signal.signal.aborted)return
      setEntries(results.flatMap(row=>row.status==='fulfilled'?row.value:[]).sort((a,b)=>b.lastMessageAt.localeCompare(a.lastMessageAt)))
      setStatus(results.some(row=>row.status==='rejected')?'部分对话暂时无法读取。':'')
    })
    return ()=>signal.abort()
  },[projects,refreshKey])
  const [historyDanger,setHistoryDanger]=useState<DangerAction|null>(null)
  const [editing,setEditing]=useState<{id:string;title:string}|null>(null)
  const [saving,setSaving]=useState(false)
  async function update(row:Conversation){
    if(!editing||saving||!editing.title.trim())return
    setSaving(true);setStatus('')
    try{
      const route=`${path(row.projectId)}/conversations/${encodeURIComponent(row.id)}` as const
      await apiClient.patch(route,{title:editing.title.trim()})
      onChanged?.(row.id,false)
      setEditing(null)
    }catch(error){setStatus(error instanceof Error?error.message:'更新会话失败。')}
    finally{setSaving(false)}
  }
  const rows=<>
    {historyDanger&&<DangerConfirmation action={historyDanger} onClose={()=>setHistoryDanger(null)}/>}
    {status&&<p role="status">{status}</p>}
    {projects.map(project=>{
      const conversations=entries.filter(row=>row.projectId===project.id)
      return conversations.length>0&&<section key={project.id} aria-label={project.name}>{(!compact||projects.length>1)&&<h3>{project.name}</h3>}
        {conversations.map(row=><div className="director-history-row" key={row.id}>
          {editing?.id===row.id?<form onSubmit={event=>{event.preventDefault();void update(row)}}>
            {<input aria-label="会话名称" autoFocus maxLength={80} value={editing.title} onChange={event=>setEditing({...editing,title:event.target.value})}/>}
            <Button size="sm" disabled={saving||!editing.title.trim()}>保存</Button>
            <Button type="button" size="sm" disabled={saving} onClick={()=>setEditing(null)}>取消</Button>
          </form>:<>
            <Button className="ui-button director-history-name" title={row.title} aria-current={row.id===activeId?'true':undefined}
              onClick={()=>{setOpen(false);onOpen(target(row))}}>{row.title}</Button>
            {canManage&&<div className="director-history-row-actions" role="group" aria-label={`会话操作：${row.title}`}>
              <Button variant="ghost" size="icon-sm" aria-label={`重命名：${row.title}`} onClick={()=>setEditing({id:row.id,title:row.title})}><Pencil size={14}/></Button>
              <Button variant="ghost" size="icon-sm" aria-label={`删除：${row.title}`} className="danger-trigger" onClick={event=>setHistoryDanger({title:`删除对话「${row.title}」？`,description:'全部对话消息与产物引用记录将被永久移除，无法撤销。已保存的画布内容和资产会保留。',confirmLabel:'删除对话',opener:event.currentTarget,run:async()=>{if(canDelete&&!canDelete(row.id))throw new Error('请先完成这条消息的发送。');await apiClient.delete(`${path(row.projectId)}/conversations/${encodeURIComponent(row.id)}`);setEntries(items=>items.filter(item=>item.id!==row.id));onChanged?.(row.id,true)}})}><Trash2 size={14}/></Button>
            </div>}
          </>}
        </div>)}
      </section>
    })}
  </>
  if(compact)return <div className="canvas-agent-history">
    <Popover.Root open={open} onOpenChange={value=>{setOpen(value);if(!value&&!saving)setEditing(null)}}>
      <Popover.Trigger asChild><Button type="button" variant="ghost" size="icon-sm" aria-label="对话历史" title="对话历史" onKeyDown={event=>{if(event.key===' ')event.stopPropagation()}}><History size={16} aria-hidden="true"/></Button></Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="canvas-agent-history-popover" side="bottom" align="center" sideOffset={8} collisionPadding={12} aria-label="对话历史">
          <h2>对话历史</h2>
          {onNew&&<Button className="ui-button" onClick={()=>{setOpen(false);onNew()}}>新建对话</Button>}
          <div className="server-director-history">{rows}</div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  </div>
  return <section className="server-director-history" aria-label="对话历史">
    <div className="server-card-head"><h2>对话</h2><Button className="ui-button" onClick={onNew}>新建对话</Button></div>
    {rows}
  </section>
}

export function DirectorSessionBar({title,onNew,disabled=false}:{title?:string;onNew?:()=>void;disabled?:boolean}){
  return <div className="director-session-bar">
    <span title={title}>{title||'未命名会话'}</span>
    {onNew&&<Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={onNew}><Plus size={14}/>新对话</Button>}
  </div>
}

function usageText(rows:Invocation[]){
  const value=(key:keyof Usage)=>{
    const known=rows.flatMap(row=>{const amount=row.usage?.[key];return typeof amount==='number'&&Number.isSafeInteger(amount)&&amount>=0?[amount]:[]})
    if(!known.length)return '暂无数据'
    return known.reduce((a,b)=>a+b,0).toLocaleString()+(known.length<rows.length?'（部分）':'')
  }
  return `输入 ${value('inputTokens')} · 输出 ${value('outputTokens')} · 总计 ${value('totalTokens')}`
}

function skillStatus(run:Run,label:string,hasReply:boolean){
  if(['running','queued'].includes(run.jobState)&&run.controlRequested==='cancel')return `${label} · 正在请求取消`
  if(run.jobState==='running'&&run.controlRequested==='pause')return `${label} · 等待当前步骤完成后暂停`
  if(run.jobState==='paused')return `已暂停 · ${label}`
  if(run.jobState==='completed')return `已完成 ${label}`
  if(!hasReply&&['queued','running'].includes(run.jobState))return `正在执行 ${label}`
  return `${label} · ${statusLabel(run)}`
}

function statusLabel(run:Run){
  if(['running','queued'].includes(run.jobState)&&run.controlRequested)return run.controlRequested==='cancel'?'取消中':'暂停中'
  return ({queued:'排队中',running:'执行中',completed:'已完成',failed:'执行失败',paused:'已暂停',cancelled:'已取消',
    outcome_unknown:'执行中断'} as Record<string,string>)[run.jobState]??run.status
}

const contextFieldLabel:Record<ProjectContextChange['field'],string>={description:'项目描述',visualStyle:'视觉风格',constraints:'创作约束'}
const contextValueText=(value:string|string[])=>Array.isArray(value)?value.join('\n'):value

function ReplyAction({label,tooltip=label,action,boundary,...props}:ComponentProps<typeof Button>&{label:string;tooltip?:string;action:string;boundary:HTMLElement|null|undefined}){
  return <Tooltip.Root>
    <Tooltip.Trigger asChild><Button type="button" size="icon-xs" className="director-action-icon" variant="ghost" data-action={action} data-tooltip={tooltip} aria-label={label} {...props}/></Tooltip.Trigger>
    <Tooltip.Portal><Tooltip.Content className="director-tooltip" side="top" sideOffset={6} collisionPadding={8} collisionBoundary={boundary??undefined} avoidCollisions hideWhenDetached>{tooltip}</Tooltip.Content></Tooltip.Portal>
  </Tooltip.Root>
}

function LiveDirectorReply({text,live,onFrame}:{text:string;live:boolean;onFrame:()=>void}){
  const shown=useTypewriterText(text,live)
  useLayoutEffect(onFrame,[shown,onFrame])
  return <div className={shown!==text?'director-typewriter-caret':undefined}><DirectorReply text={shown}/></div>
}
const justSubmitted=new WeakSet<DirectorTarget>()


export function DirectorExperienceRoutingCard({experience,onOpenExport,onOpenCanvas}:{experience:CanvasExperience;onOpenExport?:()=>void;onOpenCanvas?:()=>void}){
 if(experience==='standalone-preview')return <aside className="director-routing-card standalone" role="note"><strong>此品类适合独立引擎工程</strong><p>独立预览与引擎工程</p><button type="button" onClick={onOpenExport}>前往游戏工程 / 导出</button></aside>
 return <aside className="director-routing-card canvas-world" role="note"><strong>可直接在画布试玩</strong><p>切换顶部「试玩世界」即可试玩</p><button type="button" onClick={onOpenCanvas}>打开试玩世界</button></aside>
}

export function DirectorThread({active,userId,scope,canWrite,canManageProject=false,onSubmitted,onCompleted,onProjectContextSynced,compact=false,onNew,canvasActions,canvasSaveState,canvasExperience,paradigmId,onOpenExport,onOpenCanvas,...composerOptions}:ComposerOptions&{
  active:DirectorTarget;userId:string;scope?:string;canWrite:boolean;canManageProject?:boolean;onNew?:()=>void;compact?:boolean;canvasActions?:RefObject<DirectorCanvasActions|null>;canvasSaveState?:string;canvasExperience?:CanvasExperience;paradigmId?:string;onOpenExport?:()=>void;onOpenCanvas?:()=>void;onSubmitted:(target:DirectorTarget)=>void;onCompleted:()=>void;onProjectContextSynced?:()=>void
}){
  const resolvedExperience=canvasExperience??inferCanvasExperience(paradigmId,active.conversationId)
  const [conversion,setConversion]=useState<{id:string;previous?:string;error?:boolean}|null>(null)
  const saved=()=>{const pending=readDirectorSubmission(userId,scope);return pending?.conversationId===active.conversationId?submissionText(pending):''}
  const [draft,setDraft]=useState(saved),[detail,setDetail]=useState<Detail|null>(null),[error,setError]=useState(''),[readError,setReadError]=useState(''),[busy,setBusy]=useState(false)
  const [proposalBusy,setProposalBusy]=useState(''),[proposalErrors,setProposalErrors]=useState<Record<string,string>>({}),[proposalStates,setProposalStates]=useState<Record<string,ProjectContextProposalResolution>>({})
  const writing=useRef(false),completed=useRef(new Set<string>())
  const [history,setHistory]=useState<{conversation:string;ids:Set<string>}|null>(null)
  const submittedRun=useRef(justSubmitted.has(active)?(active as DirectorTarget&{runId:string}).runId:'')
  const refreshPoll=useRef<()=>void>(()=>{})
  useEffect(()=>{
    const controller=new AbortController()
    let polling=false,activeRuns=false
    let timer:ReturnType<typeof setTimeout>
    async function poll(){
      clearTimeout(timer)
      if(controller.signal.aborted||document.hidden||polling)return
      polling=true
      try{
        const data=await apiClient.get<Detail>(`${path(active.projectId)}/conversations/${encodeURIComponent(active.conversationId)}`,controller.signal)
        if(!controller.signal.aborted){
          const freshId=submittedRun.current
          setHistory(previous=>previous?.conversation===data.conversation.id?previous:{conversation:data.conversation.id,ids:new Set(data.runs.filter(run=>run.id!==freshId&&!['queued','running'].includes(run.jobState)).map(run=>run.id))})
          activeRuns=data.runs.some(run=>['queued','running'].includes(run.jobState))
          if(data.runs.some(run=>run.id===freshId))submittedRun.current=''
          setDetail(data);setReadError('')
          const finished=data.runs.filter(run=>!['queued','running','paused'].includes(run.jobState)&&!completed.current.has(run.id))
          if(finished.length)window.dispatchEvent(new CustomEvent('forge-production-plan-refresh',{detail:{projectId:active.projectId,canvasId:data.conversation.canvasId}}))
          const fresh=finished.filter(run=>run.steps.some(step=>step.status==='succeeded'))
          finished.forEach(run=>completed.current.add(run.id))
          if(fresh.length)onCompleted()
        }
      }catch(reason){
        if(!controller.signal.aborted){
          if(reason instanceof ApiClientError&&[401,403,404].includes(reason.status)){
            setDetail(null)
            controller.abort()
          }
          setReadError(reason instanceof ApiClientError&&[401,403,404].includes(reason.status)
            ?reason.message:'暂时无法连接，正在重新获取对话…')
        }
      }finally{polling=false;if(!controller.signal.aborted&&!document.hidden)timer=setTimeout(poll,activeRuns||writing.current||submittedRun.current?350:1800)}
    }
    refreshPoll.current=()=>void poll()
    document.addEventListener('visibilitychange',poll)
    void poll()
    return ()=>{controller.abort();clearTimeout(timer);document.removeEventListener('visibilitychange',poll)}
  },[active.projectId,active.conversationId,onCompleted])

  const readingOpener=useRef<HTMLElement|null>(null)
  const [reading,setReading]=useState<(ArtifactContent&{linkToCanvas?:boolean;allowAddToCanvas?:boolean})|null>(null),[actionStatus,setActionStatus]=useState('')
  const [waitingCanvasSave,setWaitingCanvasSave]=useState(false)
  const [syncingContextId,setSyncingContextId]=useState('')
  useEffect(()=>{
    if(!waitingCanvasSave)return
    if(canvasSaveState==='Saved'){
      setActionStatus('已添加到画布并保存。')
      setWaitingCanvasSave(false)
    }else if(canvasSaveState==='Error'||canvasSaveState==='Conflict'){
      setActionStatus('已添加到画布，但保存失败，请检查画布保存状态。')
      setWaitingCanvasSave(false)
    }
  },[waitingCanvasSave,canvasSaveState])
  function addTextToCanvas(text:string){
    const added=Boolean(canvasActions?.current?.addText(text))
    if(!added){
      setWaitingCanvasSave(false)
      setActionStatus('当前画布无法添加文字，请检查画布保存状态。')
      return false
    }
    if(canvasSaveState==='Saved'){
      setWaitingCanvasSave(false)
      setActionStatus('已添加到画布并保存。')
    }else{
      setWaitingCanvasSave(true)
      setActionStatus('已添加到画布，等待保存。')
    }
    return true
  }
  async function syncProjectContext(replyId:string,content:string){
    if(syncingContextId||scope)return
    setSyncingContextId(replyId);setError('')
    try{
      const overview=await apiClient.get<{project:{name:string;revision:number};context:{description:string;visualStyle:string;constraints:string[]}}>(path(active.projectId))
      const summary=extractProjectContextSummary(content)
      await apiClient.patch(path(active.projectId),{
        expectedRevision:overview.project.revision,
        name:overview.project.name,
        description:summary.description||overview.context.description,
        visualStyle:summary.visualStyle||overview.context.visualStyle,
        constraints:summary.constraints.length?summary.constraints:overview.context.constraints,
      })
      setActionStatus('已将核心摘要同步到「项目管理 → 项目信息」。')
      onProjectContextSynced?.()
    }catch(reason){
      setError(reason instanceof Error?reason.message:'同步项目信息失败。')
    }finally{setSyncingContextId('')}
  }
  function openReading(content:ArtifactContent&{linkToCanvas?:boolean;allowAddToCanvas?:boolean},opener:HTMLElement){
    readingOpener.current=opener
    setReading(content)
  }
  function openPlanBoard(planId:string){
    if(canvasActions?.current){
      if(!canvasActions.current.locatePlan(planId))setActionStatus('当前画布未显示这个制作规划。')
      return
    }
    if(!detail)return
    const url=new URL(location.href)
    url.searchParams.set('view','canvas');url.searchParams.set('project',detail.conversation.projectId);url.searchParams.set('canvas',detail.conversation.canvasId)
    url.hash='plan-'+encodeURIComponent(planId);location.assign(url.href)
  }
  function addArtifact(ref:ArtifactMessageReference,title:string){
    const added=Boolean(canvasActions?.current?.addArtifact(ref,title))
    setActionStatus(added?'已关联到画布。':'当前画布无法添加引用，请检查画布保存状态。')
    return added
  }
  const [copied,setCopied]=useState('')
  const copyTimer=useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(()=>()=>clearTimeout(copyTimer.current),[])
  async function copyReply(text:string,incomplete=false,id?:string){
    try{await navigator.clipboard.writeText(text);if(id){clearTimeout(copyTimer.current);setCopied(id);copyTimer.current=setTimeout(()=>setCopied(''),1800)}setActionStatus(incomplete?'已复制已有正文。':'已复制完整回复。')}
    catch{setActionStatus('复制失败，可以选中文本后手动复制。')}
  }
  const [quotedReply,setQuotedReply]=useState<string|null>(null)
  const [quotedCanvasText,setQuotedCanvasText]=useState<string|null>(null)
  function quoteCanvasText(id:string){composerOptions.onClearReference?.();setQuotedReply(null);setQuotedCanvasText(id);requestAnimationFrame(()=>messagesRef.current?.parentElement?.querySelector('textarea')?.focus())}
  function attach(object:ReferencedObject){
    composerOptions.onReference?.(object)
    requestAnimationFrame(()=>messagesRef.current?.parentElement?.querySelector('textarea')?.focus())
  }
  function imageForReply(id:string){
    const runId=detail?.messages.find(message=>message.id===id)?.runId
    return deliveryReference(detail?.runs.find(run=>run.id===runId)?.deliveries?.find(d=>d.kind!=='text'&&d.materialId))
  }
  function quoteReply(id:string){
    const image=imageForReply(id)
    if(image)attach(image)
    else composerOptions.onClearReference?.()
    setQuotedCanvasText(null);setQuotedReply(id)
    requestAnimationFrame(()=>messagesRef.current?.parentElement?.querySelector('textarea')?.focus())
  }
  const pending=readDirectorSubmission(userId,scope)
  const retrying=pending?.conversationId===active.conversationId
  const working=detail?.runs.some(run=>['queued','running','paused'].includes(run.jobState))
  const latestReply=detail?.messages.filter(message=>message.role==='assistant'&&!parseProjectContextProposalResolution(message.content)).at(-1)
  const conversationResolutions=new Map((detail?.messages??[]).flatMap(message=>{
    const resolution=message.role==='assistant'?parseProjectContextProposalResolution(message.content)?.resolution:null
    return resolution?[[resolution.proposalRunId,resolution] as const]:[]
  }))
  const latestActions=latestReply?(readSuggestedActions(latestReply.suggestedActions)??fallbackReplySuggestedActions(latestReply.content,latestReply.kind,Boolean(imageForReply(latestReply.id)))):[]
  const pendingContextProposalId=(detail?.messages??[]).reduce((pending,message)=>{
    if(message.role!=='assistant')return pending
    const proposal=parseProjectContextProposal(message.content)?.proposal
    if(!proposal)return pending
    return proposalStates[proposal.proposalRunId]||conversationResolutions.get(proposal.proposalRunId)?pending:proposal.proposalRunId
  },'')
  async function send(options:AgentTaskOptions={},conversion?:string,overridePrompt?:string,followup?:{quotedReplyId:string;autoReferenceDelivery?:ReferencedObject;contextObjectId?:string}){
    const prompt=conversion?'将引用的完整策划转换为制作画布。':overridePrompt??draft.trim()
    if(writing.current||busy||!(retrying?submissionText(pending):prompt)||working&&!retrying)return false

    const requestedProposalAction=conversion||retrying&&pending.directSkill?undefined:requestedProjectContextProposalAction(prompt)
    if(pendingContextProposalId&&requestedProposalAction){
      if(requestedProposalAction==='confirm'&&!canManageProject){setError('只有项目所有者或管理员可以确认替换。');return false}
      if(requestedProposalAction==='cancel'&&!canWrite){setError('当前账号没有取消此草稿的权限。');return false}
      writing.current=true;setBusy(true);setError('')
      try{const resolved=await resolveContextProposal(pendingContextProposalId,requestedProposalAction);if(resolved)setDraft('');return resolved}
      finally{writing.current=false;setBusy(false)}
    }
    writing.current=true
    refreshPoll.current()
    setBusy(true);setError('')
    try{
      const image=followup?.autoReferenceDelivery
      const settings=retrying?pending:{...options,...(image?{referenceObjectId:image.id,referenceMaterialId:image.materialId}:{}),preserveDraft:Boolean(followup),
        productionTask:followup?undefined:canvasActions?.current?.selectedProductionTask(prompt),
        contextObjectId:followup?image?.id??followup.contextObjectId:quotedCanvasText??options.contextObjectId,quotedReplyId:followup?.quotedReplyId??conversion??quotedReply??undefined}
      const next=await submitDirector(userId,{...settings,projectId:active.projectId,conversationId:active.conversationId,prompt:retrying?pending.prompt:prompt},scope)
      if(!conversion){if(!settings.preserveDraft)setDraft('');setQuotedReply(null);setQuotedCanvasText(null)}
      submittedRun.current=next.runId;refreshPoll.current();onSubmitted(next);return true
    }catch(reason){setError(reason instanceof Error?reason.message:'发送失败，请重试。');return false}
    finally{writing.current=false;setBusy(false)}
  }
  const [confirmation,setConfirmation]=useState<DangerAction|null>(null)
  async function rerun(id:string,action:'rerun'|'continue'='rerun'){
    if(writing.current)return
    if(action==='rerun'){
      setConfirmation({title:'重新执行？',description:'重新执行会保留已有产物和执行记录，并创建新的执行记录，可能产生额外费用。',confirmLabel:'重新执行',opener:document.activeElement instanceof HTMLElement?document.activeElement:null,run:()=>executeRun(id,action)})
    }else await executeRun(id,action)
  }
  async function executeRun(id:string,action:'rerun'|'continue'){
    if(writing.current)return
    writing.current=true;setBusy(true);setError('')
    try{
      await apiClient.post(`${path(active.projectId)}/conversations/${encodeURIComponent(active.conversationId)}/${action}/${encodeURIComponent(id)}`,{})
      notifyCanvasGenerationsChanged(active.projectId,active.canvasId)
      onSubmitted(active)
    }catch(error){setError(error instanceof Error?error.message:action==='continue'?'继续生成失败。':'重新执行失败。')}
    finally{writing.current=false;setBusy(false)}
  }
  async function control(id:string,action:'pause'|'cancel'|'resume'){
    setBusy(true);setError('')
    try{
      await apiClient.post(`${path(active.projectId)}/runs/${encodeURIComponent(id)}/control`,{action})
      notifyCanvasGenerationsChanged(active.projectId,active.canvasId)
    }
    catch(reason){setError(reason instanceof Error?reason.message:'更新任务失败。')}
    finally{setBusy(false)}
  }
  async function resolveContextProposal(proposalRunId:string,action:'confirm'|'cancel'){
    if(proposalBusy)return false
    setProposalBusy(proposalRunId);setProposalErrors(current=>({...current,[proposalRunId]:''}))
    try{
      const result=await apiClient.post<{status:'applied'|'cancelled'|'stale';projectRevision?:number}>(
        `${path(active.projectId)}/conversations/${encodeURIComponent(active.conversationId)}/context-proposals/${encodeURIComponent(proposalRunId)}` as `/api/v1/${string}`,
        {action},`context-proposal:${active.projectId}:${proposalRunId}:${action}`)
      setProposalStates(current=>({...current,[proposalRunId]:{version:1,proposalRunId,status:result.status,...(result.projectRevision?{projectRevision:result.projectRevision}:{})}}))
      onSubmitted(active)
      return true
    }catch(reason){setProposalErrors(current=>({...current,[proposalRunId]:reason instanceof Error?reason.message:'处理上下文草稿失败，请重试。'}));return false}
    finally{setProposalBusy('')}
  }
  const messagesRef=useRef<HTMLDivElement>(null)
  const followMessages=useRef(true)
  const followReply=useCallback(()=>{const list=messagesRef.current;if(compact&&list&&followMessages.current)list.scrollTop=list.scrollHeight},[compact])
  useLayoutEffect(()=>{const list=messagesRef.current;if(compact&&list&&followMessages.current)list.scrollTop=list.scrollHeight},[compact,detail])
  const invocations=detail?.invocations??[]
  const planIntent=new Map(invocations.filter(row=>row.intent).map(row=>[row.runId,row.intent]))
  const rootByAttempt=new Map<string,string>()
  const visibleRuns=new Map<string,Run>()
  for(const run of detail?.runs??[]){
    const root=run.continueFrom?(rootByAttempt.get(run.continueFrom)??run.continueFrom):run.id
    rootByAttempt.set(run.id,root)
    visibleRuns.set(root,run)
  }
  const finalReplies=new Map((detail?.messages??[]).flatMap(message=>message.runId?[[message.runId,message] as const]:[]))
  const progressByRun=new Map(detail?.progress?.runs.map(row=>[row.runId,row]))
  const activeRun=Array.from(visibleRuns.values()).reverse().find(run=>['queued','running','paused'].includes(run.jobState))
  const activeWaitingForSkillPause=Boolean(activeRun?.directSkill&&activeRun.jobState==='running'&&activeRun.controlRequested==='pause')
  const activeControllable=Boolean(canWrite&&!retrying&&activeRun&&(!activeRun.controlRequested||activeWaitingForSkillPause))
  const activeControlPending=Boolean(!retrying&&activeRun&&activeRun.controlRequested&&!activeWaitingForSkillPause)
  const runControls:AgentRunControls|null=activeControllable&&activeRun?{
    canPause:activeRun.jobState==='running',
    pauseDisabled:busy||activeWaitingForSkillPause,
    pauseTitle:activeWaitingForSkillPause?'等待当前步骤完成后暂停':'暂停',
    canResume:Boolean(activeRun.recovery?.actions.includes('resume')),
    resumeDisabled:busy,
    canCancel:true,
    cancelDisabled:busy,
    onPause:()=>void control(activeRun.id,'pause'),
    onResume:()=>void control(activeRun.id,'resume'),
    onCancel:()=>void control(activeRun.id,'cancel'),
  }:null
  return <section className={`server-director-thread ${compact?'is-compact':''}`} aria-label="当前对话">
    {confirmation&&<DangerConfirmation action={confirmation} onClose={()=>setConfirmation(null)}/>}
    {compact&&<DirectorSessionBar title={detail?.conversation.title} onNew={onNew} disabled={busy||retrying}/>}
    {readError&&<p className="server-error" role="status">{readError}</p>}
    {!detail&&!readError&&<p className="director-thread-loading" role="status"><GenerationSpinner size={14}/><span>正在读取对话…</span></p>}
    {detail&&<>
      {resolvedExperience&&!compact&&<DirectorExperienceRoutingCard experience={resolvedExperience} onOpenExport={onOpenExport} onOpenCanvas={onOpenCanvas}/>}
      {!compact&&<h3>{detail.conversation.title}</h3>}
      {!compact&&<details><summary>技术信息</summary><p>{usageText(invocations)}</p></details>}
      <div className="server-director-messages" ref={messagesRef} role="log" aria-label="对话消息" onScroll={event=>{
        const list=event.currentTarget
        followMessages.current=list.scrollHeight-list.scrollTop-list.clientHeight<32
      }}>
        {detail.messages.flatMap<{message:Message;run:Run|undefined;showUser:boolean}>(message=>{
          if(message.runId&&detail.runs.some(row=>row.id===message.runId))return []
          const linked=Array.from(visibleRuns.values()).filter(row=>row.messageId===message.id)
          return linked.length?linked.map((run,index)=>({message,run,showUser:index===0})):
            [{message,run:undefined,showUser:true}]
        }).map(({message,run,showUser})=>{
          const reply=run?finalReplies.get(run.id):message.role==='assistant'?message:undefined
          const linkedPlan=reply&&detail.convertedPlans?.[reply.id]
          const conversionRun=reply&&detail.runs.filter(r=>r.conversionSourceId===reply.id).at(-1)
          const local=conversion&&conversion.id===reply?.id?conversion:null
          const waiting=Boolean(local&&!local.error&&conversionRun?.id===local.previous||conversionRun&&['queued','running','paused'].includes(conversionRun.jobState))
          const blocked=!linkedPlan&&(waiting||Boolean(working)||busy||retrying)
          const progress=run?progressByRun.get(run.id):undefined
          const events=progress?.events??[]
          const lastActivity=events.reduce((latest,event)=>Math.max(latest, Date.parse(event.endedAt??event.at)),
            Date.parse(progress?.previewUpdatedAt??run?.startedAt??'')||0)
          const active=run?.jobState==='running'
          const interrupted=Boolean(run&&['failed','cancelled','outcome_unknown'].includes(run.jobState))
          const contextProposal=reply?parseProjectContextProposal(reply.content):null
          if(reply&&parseProjectContextProposalResolution(reply.content))return null
          const proposalRunId=contextProposal?.proposal.proposalRunId
          const savedResolution=proposalRunId?conversationResolutions.get(proposalRunId):undefined
          const proposalResolution=proposalRunId?proposalStates[proposalRunId]??savedResolution:undefined
          const visibleMessage=contextProposal?.message??reply?.content??progress?.partial??progress?.preview
          const artifact=reply&&!contextProposal?readArtifactMetadata(reply.artifact):undefined
          const planConfirmation=isProductionPlanConfirmationReply({kind:reply?.kind,text:visibleMessage,intent:run?planIntent.get(run.id):undefined,productionPlanResult:run?.productionPlanResult})
          const confirmationPlanId=planConfirmation?resolveConfirmationPlanId({productionPlanResult:run?.productionPlanResult,conversionSourceId:run?.conversionSourceId,convertedPlans:detail.convertedPlans}):undefined
          const messageRef:ArtifactMessageReference|undefined=reply?{kind:'agent-message',conversationId:detail.conversation.id,messageId:reply.id}:undefined
          const partial=Boolean(interrupted&&!reply&&visibleMessage)
          const failureDetail=run?.failureReason?failureReasons[run.failureReason]:undefined
          const state=run?.directSkill?skillStatus(run,run.directSkill.label,Boolean(reply)):run?(contextProposal&&!proposalResolution?'等待确认'
            :run.controlRequested==='cancel'&&active?'正在请求取消'
            :active&&run.continueFrom?'正在续写':active?(reply?'正在保存结果':visibleMessage?'正在回答':directorPhase(events)):run.jobState!=='outcome_unknown'&&run.workflowFailure?(run.workflowFailure==='partial'?'Workflow 部分完成':'Workflow 执行失败'):run.deliveries?.length&&interrupted?'部分产物已交付':statusLabel(run)):undefined
          return <Fragment key={run?rootByAttempt.get(run.id):message.id}>
            {showUser&&!run?.directSkill&&message.role==='user'&&<article className="is-user"><strong className="director-message-author">你</strong><p className="director-message-text director-plain-text">{run?.conversionSourceId?'自动拆解任务清单':message.content}</p></article>}
            {(run||reply)&&<article className="director-run-status" data-run-id={run?.id}>
              <strong className="director-message-author">Game Director</strong>
              {run&&<div className="director-run-row">
                <div className="director-run-timing">
                  <span className="generation-status-inline" role="status">
                    {active&&<GenerationSpinner size={14}/>}
                    {state}
                  </span>
                  {run.startedAt&&<DirectorElapsed startedAt={run.startedAt} completedAt={run.completedAt} running={active} lastActivity={run.directSkill?0:lastActivity}/>}
                </div>
              </div>}
              <div className="director-reply-bubble" data-state={run?.jobState}>
              {run&&<DirectorProgress events={events} skillLabel={run.directSkill?.label} collapse={Boolean(run.directSkill)||Boolean(visibleMessage)||!['running','queued','paused'].includes(run.jobState)} interrupted={interrupted} running={['queued','running'].includes(run.jobState)} paused={run.jobState==='paused'}/>}
              {artifact&&messageRef&&visibleMessage?<ArtifactCard artifact={artifact}
                onOpen={opener=>openReading({reference:messageRef,title:artifact.title,text:visibleMessage,linkToCanvas:true},opener)}
                onCopy={()=>void copyReply(visibleMessage)}
                onAdd={canWrite&&canvasActions?()=>addArtifact(messageRef,artifact.title):undefined}
                onQuote={canWrite&&!busy&&!retrying?()=>quoteReply(messageRef.messageId):undefined}/>
                :visibleMessage&&<LiveDirectorReply key={run?.id??reply?.id} text={visibleMessage} live={Boolean(run&&history?.conversation===detail.conversation.id&&!history.ids.has(run.id))} onFrame={followReply}/>}
              {run?.deliveries?.map((delivery,index)=>delivery.materialId&&delivery.kind!=='text'?<DirectorDeliveryImage key={delivery.id} projectId={detail.conversation.projectId} materialId={delivery.materialId} name={delivery.name??'画布图片'} version={delivery.version} candidate={delivery.kind==='asset-candidate'}
                onQuote={canWrite&&!busy&&!retrying?url=>{setQuotedCanvasText(null);setQuotedReply(null);attach(deliveryReference(delivery,url)!)}:undefined}
                onLocate={canvasActions&&delivery.canvasObjectId?()=>{if(!canvasActions.current?.locate(delivery.canvasObjectId!))setActionStatus('当前画布未显示这个对象。')}:undefined}/>:<div className="director-reply-actions" key={delivery.id} aria-label={delivery.kind==='text'?'文本产物':delivery.kind==='image'?'图片产物':'资产产物'}>
                <span>{delivery.name??(delivery.kind==='text'?'画布文本':delivery.kind==='image'?'画布图片':'资产')}{run.deliveries!.length>1?` ${index+1}`:''}{delivery.version!=null?` · v${delivery.version}`:''}{delivery.kind==='asset-candidate'?' · 候选':''}</span>
                {canvasActions&&delivery.kind==='text'&&<Button type="button" size="sm" variant="ghost" onClick={event=>{
                  const text=canvasActions.current?.readText(delivery.id)
                  if(text)openReading({reference:{kind:'canvas-text',canvasId:detail.conversation.canvasId,objectId:delivery.id},title:delivery.name??'画布文本',text},event.currentTarget)
                  else setActionStatus('暂时无法读取画布文本。')
                }}>阅读文本</Button>}
                {canvasActions&&(delivery.kind==='image'||delivery.kind==='text'||delivery.canvasObjectId)&&<Button type="button" size="sm" variant="ghost" onClick={()=>{
                  if(!canvasActions.current?.locate(delivery.canvasObjectId??delivery.id))setActionStatus('当前画布未显示这个对象。')
                }}>定位画布</Button>}
              </div>)}
              {partial&&run&&visibleMessage&&<section className="director-recovery" aria-label="回复恢复">
                <strong className="director-reply-incomplete">回复未完成</strong>
                <p>已生成的内容已保留。</p>
                <div className="director-reply-actions" role="group" aria-label="恢复操作">
                  {canWrite&&visibleMessage.length<48000&&<Button type="button" size="sm" variant="outline" disabled={busy||Boolean(working)||retrying} onClick={()=>void rerun(run.id,'continue')}>继续生成</Button>}
                  {canWrite&&run.recovery?.actions.includes('rerun')&&<Button type="button" size="sm" variant="ghost" disabled={busy||Boolean(working)||retrying} onClick={()=>void rerun(run.id)}>重新执行</Button>}
                  <Button type="button" size="sm" variant="ghost" onClick={()=>void copyReply(visibleMessage,true)}>复制正文</Button>
                </div>
                {(failureDetail||run.recovery?.reason)&&<details><summary>中断详情</summary><p>{[failureDetail,run.recovery?.reason].filter(Boolean).join(' ')}</p></details>}
              </section>}
              {contextProposal&&proposalRunId&&<section className="director-context-proposal" aria-label="项目上下文替换草稿">
                <h4>项目上下文替换草稿</h4>
                {contextProposal.proposal.changes.map(change=><div className="director-context-change" key={change.field}>
                  <strong>{contextFieldLabel[change.field]}</strong>
                  <div><span>当前</span><p>{contextValueText(change.before)||'（空）'}</p></div>
                  <div><span>替换为</span><p>{contextValueText(change.after)||'（空）'}</p></div>
                </div>)}
                {proposalResolution?.status==='applied'?<p className="director-context-resolution" role="status">已同步到项目信息</p>
                  :proposalResolution?.status==='cancelled'?<p className="director-context-resolution" role="status">已取消</p>
                  :proposalResolution?.status==='stale'?<p className="director-context-resolution" role="status">项目上下文已变化，请重新生成草稿。</p>
                  :<div className="director-context-proposal-actions">
                    {canManageProject&&<Button className="ui-button primary" disabled={Boolean(proposalBusy)} onClick={()=>void resolveContextProposal(proposalRunId,'confirm')}>{proposalBusy===proposalRunId?'正在写回…':'确认并替换'}</Button>}
                    {canWrite&&<Button variant="outline" className="ui-button" disabled={Boolean(proposalBusy)} onClick={()=>void resolveContextProposal(proposalRunId,'cancel')}>取消</Button>}
                    {!canManageProject&&<span role="note">需项目所有者或管理员确认替换。</span>}
                  </div>}
                {proposalErrors[proposalRunId]&&<p className="director-context-proposal-error" role="alert">{proposalErrors[proposalRunId]}</p>}
              </section>}
              {run&&<>
                {!partial&&run.recovery?.reason&&<p className="director-run-note">{run.recovery.reason}</p>}
                {!partial&&canWrite&&run.recovery?.actions.includes('rerun')&&<Button type="button" className="director-rerun-button" variant="ghost" size="sm" disabled={busy||Boolean(working)} onClick={()=>void rerun(run.id)}>重新执行</Button>}
                {canWrite&&run.recovery?.actions.includes('edit')&&<Button variant="ghost" disabled={busy||Boolean(working)||retrying} onClick={()=>setDraft(message.content)}>修改后执行</Button>}
                {!partial&&run.jobState==='failed'&&<p className="director-run-note">{run.configurationError==='STORAGE_UNAVAILABLE'?'服务端尚未连接对象存储，图片无法保存到画布。':run.configurationError==='MODEL_NOT_CONFIGURED'?'服务端尚未配置可用模型。':'可在执行记录中查看失败位置。'}</p>}
              </>}
              </div>
              {reply&&visibleMessage&&!artifact&&<Tooltip.Provider delayDuration={200}><div className="director-reply-actions" role="group" aria-label="回复操作">
                <ReplyAction boundary={messagesRef.current?.parentElement} action="copy" label="复制" tooltip={copied===reply.id?'已复制':'复制'} onClick={()=>void copyReply(visibleMessage,false,reply.id)}>{copied===reply.id?<Check/>:<Copy/>}</ReplyAction>
                {planConfirmation&&confirmationPlanId&&<Button type="button" size="sm" variant="ghost" onClick={()=>openPlanBoard(confirmationPlanId)}>{canvasActions?'定位制作规划':'查看制作画布'}</Button>}{planConfirmation&&confirmationPlanId&&<SequenceFramePanel projectId={detail.conversation.projectId} anchorId={confirmationPlanId} assetId={run?.id??reply?.id??'asset'} />}
                {!planConfirmation&&canWrite&&canvasActions&&<ReplyAction boundary={messagesRef.current?.parentElement} action="add-to-canvas" label="转为画布文本" onClick={()=>addTextToCanvas(visibleMessage)}><FilePlus2 aria-hidden="true"/></ReplyAction>}
                {canWrite&&<ReplyAction boundary={messagesRef.current?.parentElement} action="quote" label="引用回复" disabled={busy||retrying} onClick={()=>quoteReply(reply.id)}><Quote aria-hidden="true"/></ReplyAction>}
                <ReplyAction boundary={messagesRef.current?.parentElement} action="read" label="完整阅读" onClick={event=>openReading({reference:messageRef!,title:'完整回复',text:visibleMessage,allowAddToCanvas:!planConfirmation},event.currentTarget)}><Maximize2 aria-hidden="true"/></ReplyAction>
              </div></Tooltip.Provider>}
              {reply?.kind==='reply'&&visibleMessage&&canWrite&&!contextProposal&&(!run||run.jobState==='completed')&&isProductionBrief(visibleMessage,artifact,run?planIntent.get(run.id):undefined)&&<div className="director-reply-actions">
                <Button type="button" className="director-decompose" disabled={blocked} aria-busy={waiting} title={blocked?(waiting?'正在拆解任务…':'请先完成当前会话操作。'):undefined} onClick={async()=>{
                  if(linkedPlan){openPlanBoard(linkedPlan);return}
                  if(writing.current)return
                  setConversion({id:reply.id,previous:conversionRun?.id})
                  if(!await send({},reply.id))setConversion({id:reply.id,error:true})
                }}>{linkedPlan?'查看制作画布':waiting?'正在拆解任务…':local?.error||conversionRun?'重新拆解任务':'自动拆解任务清单'}<ArrowRight aria-hidden="true" size={16}/></Button>
                {canManageProject&&!scope&&<Button type="button" variant="outline" size="sm" disabled={Boolean(syncingContextId)||busy} onClick={()=>void syncProjectContext(reply.id,visibleMessage)}><FolderSync size={14} aria-hidden="true"/>{syncingContextId===reply.id?'正在同步…':'同步到项目信息'}</Button>}
              </div>}
              {reply&&reply.id===latestReply?.id&&(!run||run.jobState==='completed')&&canWrite&&!working&&!busy&&!retrying&&!pendingContextProposalId&&!contextProposal&&!isProductionBrief(visibleMessage??'',artifact,run?planIntent.get(run.id):undefined)&&
                <div className="director-suggested-actions" role="group" aria-label="下一步">{latestActions.map(action=><Button key={action.label} type="button" size="sm" variant="outline"
                  onClick={()=>void send({},undefined,action.prompt,{quotedReplyId:reply.id,autoReferenceDelivery:imageForReply(reply.id),contextObjectId:run?.deliveries?.length===1&&run.deliveries[0]?.kind==='text'?run.deliveries[0].canvasObjectId??run.deliveries[0].id:undefined})}>{action.label}<ArrowUpRight size={13} aria-hidden="true"/></Button>)}</div>}
            </article>}
          </Fragment>
        })}
      </div>
      {canWrite&&(retrying?pending.quotedReplyId||pending.contextObjectId:quotedReply||quotedCanvasText)&&<div className="director-reply-actions">
        <span>{quotedCanvasText?'已引用画布文本':quotedReply&&composerOptions.referencedObject?.source==='reply'?`已引用回复 · 含图片「${composerOptions.referencedObject.name}」`:'已引用回复'}</span>{!retrying&&<Button type="button" size="sm" variant="ghost" onClick={()=>{setQuotedReply(null);setQuotedCanvasText(null);if(composerOptions.referencedObject?.source==='reply')composerOptions.onClearReference?.()}}>移除引用</Button>}
      </div>}
      {canWrite&&(compact?<AgentComposer {...composerOptions} onClearReference={()=>{if(composerOptions.referencedObject?.source==='reply')setQuotedReply(null);composerOptions.onClearReference?.()}} pendingOptions={retrying?pending:null} label="继续对话" value={retrying?submissionText(pending):draft} readOnly={retrying} onChange={setDraft} onSend={send}
        runControls={runControls} generating={busy||activeControlPending}
        disabled={busy||Boolean(working)&&!retrying||!(retrying?submissionText(pending):draft).trim()} sendLabel={busy?'发送中…':activeControlPending?(activeRun?.controlRequested==='cancel'?'正在取消…':'正在暂停…'):retrying?'重试发送':'发送'}/>:<form onSubmit={event=>{event.preventDefault();void send()}}>
        <textarea aria-label="继续对话" placeholder="继续对话" value={draft} readOnly={retrying} maxLength={12000} onChange={event=>setDraft(event.target.value)}/>
        {runControls?<div className={`director-run-controls canvas-agent-send-controls${runControls.canPause||runControls.canResume?' is-split':''}`} role="group" aria-label="任务操作">
          {runControls.canPause&&<Button type="button" variant="ghost" size="icon" className="canvas-agent-send-control" data-action="pause" title={runControls.pauseTitle??'暂停'} aria-label="暂停" disabled={runControls.pauseDisabled} onClick={runControls.onPause}><Pause size={15} aria-hidden="true"/></Button>}
          {!runControls.canPause&&runControls.canResume&&<Button type="button" variant="ghost" size="icon" className="canvas-agent-send-control is-resume" data-action="resume" title="继续" aria-label="继续" disabled={runControls.resumeDisabled} onClick={runControls.onResume}><Play size={15} aria-hidden="true"/></Button>}
          {(runControls.canPause||runControls.canResume)&&runControls.canCancel&&<span className="canvas-agent-send-divider" aria-hidden="true"/>}
          {runControls.canCancel&&<Button type="button" variant="ghost" size="icon" className="canvas-agent-send-control is-cancel" data-action="cancel" title="取消" aria-label="取消" disabled={runControls.cancelDisabled} onClick={runControls.onCancel}><Square size={13} aria-hidden="true"/></Button>}
        </div>:<Button className="ui-button primary" disabled={busy||Boolean(working)&&!retrying||!(retrying?submissionText(pending):draft).trim()}>{busy?'发送中…':activeControlPending?(activeRun?.controlRequested==='cancel'?'正在取消…':'正在暂停…'):retrying?'重试发送':'发送'}</Button>}
      </form>)}
    </>}
    {actionStatus&&<p className="director-reply-feedback" role="status">{actionStatus}</p>}
    {reading&&<ArtifactReader content={reading} opener={readingOpener.current} onClose={()=>setReading(null)}
      onAdd={canWrite&&canvasActions&&reading.allowAddToCanvas!==false&&reading.reference.kind==='agent-message'?()=>
        reading.reference.kind==='agent-message'&&(reading.linkToCanvas
          ?addArtifact(reading.reference,reading.title):addTextToCanvas(reading.text)):undefined}
      onQuote={canWrite&&!busy&&!retrying?()=>{
        if(reading.reference.kind==='agent-message')quoteReply(reading.reference.messageId)
        else if(reading.reference.kind==='canvas-text')quoteCanvasText(reading.reference.objectId)
      }:undefined}/>}
    {error&&<p role="alert" className="server-error">{error}</p>}
  </section>
}

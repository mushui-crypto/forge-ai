import { DirectorElapsed, DirectorProgress, directorPhase, type DirectorEvent } from './DirectorProgress'
import { GenerationSpinner } from '@/components/ui/generation-spinner'
import type { WorkflowImageSize } from '@/infrastructure/repository/workflow-image-sizes'
import type { CanvasOutputRequest } from '@/infrastructure/repository/canvas-generation'
import { History, Pause, Pencil, Play, Plus, Square, Trash2 } from 'lucide-react'
import { Popover } from 'radix-ui'
import { AgentComposer, type GenerationType, type ComposerOptions } from '@/components/canvas/AgentComposer'
import { Fragment, lazy, memo, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { apiClient, ApiClientError } from '@/api/client'
import {AgentOptionButton} from '@/components/canvas/AgentOptionButton'
import { Button } from '@/components/ui/button'
import type { WorkspaceProject } from './CreationHome'
import { parseProjectContextProposal, parseProjectContextProposalResolution, requestedProjectContextProposalAction, type ProjectContextChange, type ProjectContextProposalResolution } from '@/agent/project-context-proposal'

export type DirectorTarget={projectId:string;conversationId:string;canvasId:string}
type Conversation=Omit<DirectorTarget,'conversationId'>&{id:string;title:string;lastMessageAt:string}
type Message={id:string;role:'user'|'assistant';kind:string;content:string;runId?:string|null}
type Run={workflowFailure?:'partial'|'failed'|null;recovery?:{actions:string[];reason:string};id:string;messageId:string;status:string;jobState:string;controlRequested:string|null;startedAt?:string|null;completedAt?:string|null;configurationError?:string|null;steps:{id:string;title:string;status:string}[]}
type Usage={inputTokens?:number|null;outputTokens?:number|null;totalTokens?:number|null}
type Invocation={id:string;runId:string;model:string|null;usage:Usage|null;status:string;name:string}
type Detail={conversation:Conversation;messages:Message[];runs:Run[];invocations:Invocation[];progress?:{version:1;runs:{runId:string;preview:string|null;previewUpdatedAt?:string|null;events:DirectorEvent[]}[]}}
type Submission={projectId:string;conversationId?:string;canvasId?:string;prompt:string;imageCount?:number;generationType?:GenerationType;modelId?:string;aspectRatio?:string;imageSize?:WorkflowImageSize;referenceObjectId?:string;output?:CanvasOutputRequest;key:string}
const path=(projectId:string)=>`/api/v1/projects/${encodeURIComponent(projectId)}` as const
const target=(row:Conversation):DirectorTarget=>({projectId:row.projectId,conversationId:row.id,canvasId:row.canvasId})

function validId(value:unknown):value is string{
  return typeof value==='string'&&value.length>0&&value.length<=160
}

const directorStorageKey=(kind:string,userId:string,scope?:string)=>
  `forge-director-${kind}:${userId}${scope?`:${scope}`:''}`

export function readDirectorSubmission(userId:string,scope?:string):Submission|null{
  try{
    const raw=sessionStorage.getItem(directorStorageKey('submit',userId,scope))
    const value=raw?JSON.parse(raw):null
    if(!value||!validId(value.projectId)||!validId(value.key)||typeof value.prompt!=='string'||!value.prompt.trim()||value.prompt.length>12000
      ||value.canvasId!==undefined&&!validId(value.canvasId)||value.conversationId!==undefined&&!validId(value.conversationId))return null
    return value
  }catch{return null}
}

export function clearDirectorSubmission(userId:string,scope?:string){
  try{sessionStorage.removeItem(directorStorageKey('submit',userId,scope))}catch{/* storage unavailable */}
}

export async function submitDirector(userId:string,input:Omit<Submission,'key'>,scope?:string){
  const previous=readDirectorSubmission(userId,scope)
  if(previous&&(previous.projectId!==input.projectId||previous.conversationId!==input.conversationId||previous.canvasId!==input.canvasId||previous.prompt!==input.prompt||previous.generationType!==input.generationType||previous.modelId!==input.modelId||previous.aspectRatio!==input.aspectRatio||previous.imageSize!==input.imageSize||previous.referenceObjectId!==input.referenceObjectId||JSON.stringify(previous.output)!==JSON.stringify(input.output)||(previous.imageCount??1)!==(input.imageCount??1)))
    throw new Error('有一条消息结果待确认，请先重试该消息。')
  const submission=previous??{...input,key:crypto.randomUUID()}
  const storageKey=directorStorageKey('submit',userId,scope)
  sessionStorage.setItem(storageKey,JSON.stringify(submission))
  try{
    const prefix=`${path(input.projectId)}/conversations` as const
    const route=input.conversationId?`${prefix}/${encodeURIComponent(input.conversationId)}/messages` as const:prefix
    const result=await apiClient.post<DirectorTarget & {runId:string}>(route,{prompt:input.prompt,canvasId:input.canvasId,imageCount:input.imageCount,generationType:input.generationType,modelId:input.modelId,aspectRatio:input.aspectRatio,imageSize:input.imageSize,referenceObjectId:input.referenceObjectId,output:input.output},submission.key)
    // Retain the acknowledged result until the destination has been persisted.
    rememberDirectorTarget(userId,result,scope)
    clearDirectorSubmission(userId,scope)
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

export function DirectorModelControl({selectedModel,configuredModel,disabled,onChange}:{
  selectedModel?:string;configuredModel?:string|null;disabled:boolean;onChange:(value:string)=>void
}){
  return <AgentOptionButton label="Agent 模型" value={selectedModel??'auto'} onValueChange={onChange} disabled={disabled}
    options={[{value:'auto',label:'自动'},...(configuredModel?[{value:configuredModel,label:configuredModel}]:[])]}/>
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
  const [editing,setEditing]=useState<{id:string;title:string;deleting:boolean}|null>(null)
  const [saving,setSaving]=useState(false)
  async function update(row:Conversation){
    if(!editing||saving||(!editing.deleting&&!editing.title.trim()))return
    if(editing.deleting&&canDelete&&!canDelete(row.id)){setStatus('请先完成这条消息的发送。');return}
    setSaving(true);setStatus('')
    try{
      const route=`${path(row.projectId)}/conversations/${encodeURIComponent(row.id)}` as const
      if(editing.deleting)await apiClient.delete(route)
      else await apiClient.patch(route,{title:editing.title.trim()})
      onChanged?.(row.id,editing.deleting)
      setEditing(null)
    }catch(error){setStatus(error instanceof Error?error.message:'更新会话失败。')}
    finally{setSaving(false)}
  }
  const rows=<>
    {status&&<p role="status">{status}</p>}
    {projects.map(project=>{
      const conversations=entries.filter(row=>row.projectId===project.id)
      return conversations.length>0&&<section key={project.id} aria-label={project.name}>{(!compact||projects.length>1)&&<h3>{project.name}</h3>}
        {conversations.map(row=><div className="director-history-row" key={row.id}>
          {editing?.id===row.id?<form onSubmit={event=>{event.preventDefault();void update(row)}}>
            {editing.deleting?<span>删除「{row.title}」？</span>:<input aria-label="会话名称" autoFocus maxLength={80} value={editing.title} onChange={event=>setEditing({...editing,title:event.target.value})}/>}
            <Button size="sm" disabled={saving||(!editing.deleting&&!editing.title.trim())}>{editing.deleting?'确认删除':'保存'}</Button>
            <Button type="button" size="sm" disabled={saving} onClick={()=>setEditing(null)}>取消</Button>
          </form>:<>
            <Button className="ui-button director-history-name" title={row.title} aria-current={row.id===activeId?'true':undefined}
              onClick={()=>{setOpen(false);onOpen(target(row))}}>{row.title}</Button>
            {canManage&&<div className="director-history-row-actions" role="group" aria-label={`会话操作：${row.title}`}>
              <Button variant="ghost" size="icon-sm" aria-label={`重命名：${row.title}`} onClick={()=>setEditing({id:row.id,title:row.title,deleting:false})}><Pencil size={14}/></Button>
              <Button variant="ghost" size="icon-sm" aria-label={`删除：${row.title}`} onClick={()=>setEditing({id:row.id,title:row.title,deleting:true})}><Trash2 size={14}/></Button>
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

function statusLabel(run:Run){
  if(run.controlRequested)return run.controlRequested==='cancel'?'取消中':'暂停中'
  return ({queued:'排队中',running:'执行中',completed:'已完成',failed:'执行失败',paused:'已暂停',cancelled:'已取消',
    outcome_unknown:'执行中断'} as Record<string,string>)[run.jobState]??run.status
}

const Markdown = lazy(async () => {
  const [{default: ReactMarkdown}, {default: remarkGfm}] = await Promise.all([
    import('react-markdown'), import('remark-gfm'),
  ])
  return {default: function DirectorMarkdown({text}:{text:string}){
    return <ReactMarkdown skipHtml disallowedElements={['img']} remarkPlugins={[remarkGfm]}
      components={{table:({children})=><div className="director-table-scroll" role="region" aria-label="回复表格" tabIndex={0}><table>{children}</table></div>}}>
      {text}
    </ReactMarkdown>
  }}
})

const DirectorReply = memo(function DirectorReply({text}:{text:string}){
  return <div className="director-message-text director-reply">
    <Suspense fallback={<p className="director-plain-text">{text}</p>}>
      <Markdown text={text}/>
    </Suspense>
  </div>
})

const contextFieldLabel:Record<ProjectContextChange['field'],string>={description:'项目描述',visualStyle:'视觉风格',constraints:'创作约束'}
const contextValueText=(value:string|string[])=>Array.isArray(value)?value.join('\n'):value

export function DirectorThread({active,userId,scope,canWrite,canManageProject=false,onSubmitted,onCompleted,compact=false,imageCount,onImageCountChange,generationType,onGenerationTypeChange,modelId,onNew,...composerOptions}:ComposerOptions&{
  active:DirectorTarget;userId:string;scope?:string;canWrite:boolean;canManageProject?:boolean;onNew?:()=>void;compact?:boolean;modelId?:string;generationType?:GenerationType;onGenerationTypeChange?:(type:GenerationType)=>void;imageCount?:number;onImageCountChange?:(count:number|undefined)=>void;onSubmitted:(target:DirectorTarget)=>void;onCompleted:()=>void
}){
  const saved=()=>{const pending=readDirectorSubmission(userId,scope);return pending?.conversationId===active.conversationId?pending.prompt:''}
  const [draft,setDraft]=useState(saved),[detail,setDetail]=useState<Detail|null>(null),[error,setError]=useState(''),[readError,setReadError]=useState(''),[busy,setBusy]=useState(false)
  const [proposalBusy,setProposalBusy]=useState(''),[proposalErrors,setProposalErrors]=useState<Record<string,string>>({}),[proposalStates,setProposalStates]=useState<Record<string,ProjectContextProposalResolution>>({})
  const writing=useRef(false),completed=useRef(new Set<string>())
  useEffect(()=>{
    const controller=new AbortController()
    let timer:ReturnType<typeof setTimeout>
    async function poll(){
      try{
        const data=await apiClient.get<Detail>(`${path(active.projectId)}/conversations/${encodeURIComponent(active.conversationId)}`,controller.signal)
        if(!controller.signal.aborted){
          setDetail(data);setReadError('')
          const fresh=data.runs.filter(run=>run.steps.some(step=>step.status==='succeeded')&&!['queued','running','paused'].includes(run.jobState)&&!completed.current.has(run.id))
          fresh.forEach(run=>completed.current.add(run.id))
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
      }finally{if(!controller.signal.aborted)timer=setTimeout(poll,1500)}
    }
    void poll()
    return ()=>{controller.abort();clearTimeout(timer)}
  },[active.projectId,active.conversationId,onCompleted])

  const pending=readDirectorSubmission(userId,scope)
  const retrying=pending?.conversationId===active.conversationId
  const working=detail?.runs.some(run=>['queued','running','paused'].includes(run.jobState))
  async function send(){
    if(writing.current||busy||!draft.trim()||working&&!retrying)return
    const pendingContextProposalId=(detail?.messages??[]).reduce((pending,message)=>{
      if(message.role!=='assistant')return pending
      const proposal=parseProjectContextProposal(message.content)?.proposal
      if(!proposal)return pending
      return proposalStates[proposal.proposalRunId]||conversationResolutions.get(proposal.proposalRunId)?pending:proposal.proposalRunId
    },'')
    const requestedProposalAction=requestedProjectContextProposalAction(draft)
    if(pendingContextProposalId&&requestedProposalAction){
      if(requestedProposalAction==='confirm'&&!canManageProject){setError('只有项目所有者或管理员可以确认替换。');return}
      if(requestedProposalAction==='cancel'&&!canWrite){setError('当前账号没有取消此草稿的权限。');return}
      writing.current=true;setBusy(true);setError('')
      try{if(await resolveContextProposal(pendingContextProposalId,requestedProposalAction))setDraft('')}
      finally{writing.current=false;setBusy(false)}
      return
    }
    writing.current=true
    setBusy(true);setError('')
    try{
      const next=await submitDirector(userId,{projectId:active.projectId,conversationId:active.conversationId,prompt:draft.trim(),imageCount:retrying?pending.imageCount:generationType==='text'?undefined:imageCount,generationType:retrying?pending.generationType:generationType,modelId:retrying?pending.modelId:modelId,aspectRatio:retrying?pending.aspectRatio:generationType==='image'?composerOptions.aspectRatio:undefined,imageSize:retrying?pending.imageSize:generationType==='image'&&composerOptions.onImageSizeChange?composerOptions.imageSize:undefined,referenceObjectId:retrying?pending.referenceObjectId:generationType==='image'?composerOptions.referenceImage?.id:undefined},scope)
      setDraft('');onSubmitted(next)
    }catch(reason){setError(reason instanceof Error?reason.message:'发送失败，请重试。')}
    finally{writing.current=false;setBusy(false)}
  }
  async function rerun(id:string){
    if(writing.current||!window.confirm('重新执行会创建独立执行记录，可能产生额外费用。继续？'))return
    writing.current=true;setBusy(true);setError('')
    try{
      await apiClient.post(`${path(active.projectId)}/conversations/${encodeURIComponent(active.conversationId)}/rerun/${encodeURIComponent(id)}`,{})
      onSubmitted(active)
    }catch(error){setError(error instanceof Error?error.message:'重新执行失败。')}
    finally{writing.current=false;setBusy(false)}
  }
  async function control(id:string,action:'pause'|'cancel'|'resume'){
    setBusy(true);setError('')
    try{await apiClient.post(`${path(active.projectId)}/runs/${encodeURIComponent(id)}/control`,{action})}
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
  useLayoutEffect(()=>{const list=messagesRef.current;if(compact&&list&&followMessages.current)list.scrollTop=list.scrollHeight},[compact,detail])
  const invocations=detail?.invocations??[]
  const conversationResolutions=new Map((detail?.messages??[]).flatMap(message=>{
    const resolution=message.role==='assistant'?parseProjectContextProposalResolution(message.content)?.resolution:null
    return resolution?[[resolution.proposalRunId,resolution] as const]:[]
  }))
  const finalReplies=new Map((detail?.messages??[]).flatMap(message=>message.runId?[[message.runId,message] as const]:[]))
  const progressByRun=new Map(detail?.progress?.runs.map(row=>[row.runId,row]))
  return <section className={`server-director-thread ${compact?'is-compact':''}`} aria-label="当前对话">
    {compact&&<DirectorSessionBar title={detail?.conversation.title} onNew={onNew} disabled={busy||retrying}/>}
    {readError&&<p className="server-error" role="status">{readError}</p>}
    {!detail&&!readError&&<p role="status">正在读取对话…</p>}
    {detail&&<>
      {!compact&&<h3>{detail.conversation.title}</h3>}
      {!compact&&<details><summary>对话累计 Token</summary><p>{usageText(invocations)}</p></details>}
      <div className="server-director-messages" ref={messagesRef} role="log" aria-label="对话消息" onScroll={event=>{
        const list=event.currentTarget
        followMessages.current=list.scrollHeight-list.scrollTop-list.clientHeight<32
      }}>
        {detail.messages.flatMap<{message:Message;run:Run|undefined;showUser:boolean}>(message=>{
          if(message.runId&&detail.runs.some(row=>row.id===message.runId))return []
          const linked=detail.runs.filter(row=>row.messageId===message.id)
          return linked.length?linked.map((run,index)=>({message,run,showUser:index===0})):
            [{message,run:undefined,showUser:true}]
        }).map(({message,run,showUser})=>{
          const reply=run?finalReplies.get(run.id):message.role==='assistant'?message:undefined
          const progress=run?progressByRun.get(run.id):undefined
          const events=progress?.events??[]
          const lastActivity=events.reduce((latest,event)=>Math.max(latest, Date.parse(event.endedAt??event.at)),
            Date.parse(progress?.previewUpdatedAt??run?.startedAt??'')||0)
          const active=run?.jobState==='running'
          const interrupted=Boolean(run&&['failed','cancelled','outcome_unknown'].includes(run.jobState))
          const controllable=canWrite&&run&&!run.controlRequested&&['queued','running','paused'].includes(run.jobState)
          const contextProposal=reply?parseProjectContextProposal(reply.content):null
          if(reply&&parseProjectContextProposalResolution(reply.content))return null
          const proposalRunId=contextProposal?.proposal.proposalRunId
          const savedResolution=proposalRunId?conversationResolutions.get(proposalRunId):undefined
          const proposalResolution=proposalRunId?proposalStates[proposalRunId]??savedResolution:undefined
          const visibleMessage=contextProposal?.message??reply?.content??progress?.preview
          const state=run?(contextProposal&&!proposalResolution?'等待确认'
            :run.controlRequested==='cancel'?'正在请求取消'
            :active?(reply?'正在保存结果':visibleMessage?'正在回答':directorPhase(events)):run.jobState!=='outcome_unknown'&&run.workflowFailure?(run.workflowFailure==='partial'?'Workflow 部分完成':'Workflow 执行失败'):statusLabel(run)):undefined
          return <Fragment key={run?.id??message.id}>
            {showUser&&message.role==='user'&&<article className="is-user"><strong className="director-message-author">你</strong><p className="director-message-text director-plain-text">{message.content}</p></article>}
            {(run||reply)&&<article className="director-run-status" data-run-id={run?.id}>
              <strong className="director-message-author">Game Director</strong>
              {run&&<div className="director-run-row">
                <div className="director-run-timing">
                  <span className="generation-status-inline" role="status">
                    {active&&<GenerationSpinner size={14}/>}
                    {state}
                  </span>
                  {run.startedAt&&<DirectorElapsed startedAt={run.startedAt} completedAt={run.completedAt} running={active} lastActivity={lastActivity}/>}
                </div>
                {controllable&&<div className="director-run-controls" role="group" aria-label="任务操作">
                  {run.jobState==='running'&&<Button type="button" variant="ghost" size="icon-xs" title="暂停" aria-label="暂停" disabled={busy} onClick={()=>void control(run.id,'pause')}><Pause/></Button>}
                  {run.recovery?.actions.includes('resume')&&<Button type="button" variant="ghost" size="icon-xs" title="继续" aria-label="继续" disabled={busy} onClick={()=>void control(run.id,'resume')}><Play/></Button>}
                  <Button type="button" variant="ghost" size="icon-xs" title="取消" aria-label="取消" disabled={busy} onClick={()=>void control(run.id,'cancel')}><Square/></Button>
                </div>}
              </div>}
              {run&&<DirectorProgress events={events} collapse={Boolean(visibleMessage)||!['running','queued','paused'].includes(run.jobState)} interrupted={interrupted}/>}
              {visibleMessage&&<DirectorReply text={visibleMessage}/>}
              {interrupted&&!reply&&visibleMessage&&<p className="director-reply-incomplete">回复未完成</p>}
              {contextProposal&&proposalRunId&&<section className="director-context-proposal" aria-label="项目上下文替换草稿">
                <h4>项目上下文替换草稿</h4>
                {contextProposal.proposal.changes.map(change=><div className="director-context-change" key={change.field}>
                  <strong>{contextFieldLabel[change.field]}</strong>
                  <div><span>当前</span><p>{contextValueText(change.before)||'（空）'}</p></div>
                  <div><span>替换为</span><p>{contextValueText(change.after)||'（空）'}</p></div>
                </div>)}
                {proposalResolution?.status==='applied'?<p className="director-context-resolution" role="status">已写回项目上下文{proposalResolution.projectRevision?` · Revision ${proposalResolution.projectRevision}`:''}</p>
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
                {run.recovery?.reason&&<p className="director-run-note">{run.recovery.reason}</p>}
                {canWrite&&run.recovery?.actions.includes('rerun')&&<Button type="button" className="director-rerun-button" variant="ghost" size="sm" disabled={busy||Boolean(working)} onClick={()=>void rerun(run.id)}>重新执行</Button>}
                {canWrite&&run.recovery?.actions.includes('edit')&&<Button variant="ghost" disabled={busy||Boolean(working)||retrying} onClick={()=>setDraft(message.content)}>修改后执行</Button>}
                {run.jobState==='failed'&&<p className="director-run-note">{run.configurationError==='STORAGE_UNAVAILABLE'?'服务端尚未连接对象存储，图片无法保存到画布。':run.configurationError==='MODEL_NOT_CONFIGURED'?'服务端尚未配置可用模型。':'可在执行记录中查看失败位置。'}</p>}
              </>}
            </article>}
          </Fragment>
        })}
      </div>
      {canWrite&&(compact?<AgentComposer {...composerOptions} imageSize={retrying?pending.imageSize:composerOptions.imageSize} aspectRatio={retrying?pending.aspectRatio:composerOptions.aspectRatio} generationType={retrying?pending.generationType:generationType} onGenerationTypeChange={onGenerationTypeChange} imageCount={retrying?pending.imageCount:imageCount} onImageCountChange={onImageCountChange} label="继续对话" value={draft} readOnly={retrying} onChange={setDraft} onSend={()=>void send()}
        disabled={busy||Boolean(working)&&!retrying||!draft.trim()} sendLabel={retrying?'重试发送':busy?'发送中…':'发送'}/>:<form onSubmit={event=>{event.preventDefault();void send()}}>
        <textarea aria-label="继续对话" placeholder="继续对话" value={draft} readOnly={retrying} maxLength={12000} onChange={event=>setDraft(event.target.value)}/>
        <Button className="ui-button primary" disabled={busy||Boolean(working)&&!retrying||!draft.trim()}>{retrying?'重试发送':'发送'}</Button>
      </form>)}
    </>}
    {error&&<p role="alert" className="server-error">{error}</p>}
  </section>
}

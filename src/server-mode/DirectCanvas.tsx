import {Button} from '@/components/ui/button'
import {LocateFixed} from 'lucide-react'
import {deferWorkflowLocation} from './workflow-location-request'
import type {CanvasOutput} from '@/services/workflow/canvas-output'
import {useProjectWorkflowNodes} from './useProjectWorkflowNodes'
import {directorCanvasImages,uploadDirectorReference} from './director-reference-images'
import {DangerConfirmation, type DangerAction} from '@/components/ui/danger-confirmation'
import type {PromotedAsset} from './promotion-intent'
import {useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {apiClient} from '@/api/client'
import {canvasObjectView} from '@/presentation/canvas-mapper'
import type {ConnectionCanvas} from '@/services/workflow/canvas-connections'
import {CanvasWorkspaceView,type DirectorCanvasActions,type CanvasAgentSelection} from '@/components/canvas/CanvasWorkspace'
import {AgentComposer,type AgentTaskOptions,type ReferencedObject} from '@/components/canvas/AgentComposer'
import {DirectorHistory,DirectorThread,clearDirectorTarget,readDirectorSubmission,rememberDirectorTarget,resumeDirectorTarget,submitDirector,type DirectorTarget} from './Director'
import {CanvasExecutionPanel} from '@/components/canvas/CanvasExecutionPanel'
import type {RunDetail} from '@/services/workflow/canvas-execution'
import {CanvasWorkflowEditorButton} from './CanvasWorkflowEditorButton'
import {requestCanvasTextImage,useServerCanvasController} from './useServerCanvasController'
export {emptyDirectCanvas} from './direct-canvas-model'

const name='未命名创作'

export function DirectCanvas({data,actorId,authEpoch,onSaved,onBack,onOpenAsset}:{
  data:ConnectionCanvas;actorId:string;authEpoch:number;onSaved:(data:ConnectionCanvas)=>Promise<void>;onBack:()=>void;onOpenAsset:(target:PromotedAsset)=>void
}){
  const id=data.document.id
  const draftPath=`/api/v1/canvas-drafts/${encodeURIComponent(id)}` as const
  const saved=data.document.revision>0
  const canvas=useServerCanvasController({data,actorId,canEdit:true,onSaved:async next=>{
    await onSaved(next??await apiClient.get<ConnectionCanvas>(draftPath))
  },direct:true})
  const {directSave}=canvas
  const workflowLocationRef=useRef<((ids:string[])=>void)|null>(null)
  const locationScope=JSON.stringify([id,actorId,authEpoch])
  const scopeRef=useRef(locationScope);scopeRef.current=locationScope
  const viewEpoch=useRef(0),alive=useRef(true),locationFrames=useRef<AbortController|null>(null)
  type LocationIntent={epoch:number;scope:string;definitionId?:string;outputId?:string}
  const editorIntent=useRef<LocationIntent|null>(null)
  const executionIntents=useRef(new Map<string,LocationIntent>())
  const [location,setLocation]=useState<LocationIntent|null>(null)
  const [definitionId,setDefinitionId]=useState<string>()
  const refreshCanvas=useCallback(()=>canvas.refreshConnections(),[canvas.refreshConnections])
  function invalidateLocation(){viewEpoch.current++;locationFrames.current?.abort();setLocation(current=>current?null:current)}
  useEffect(()=>{
    const cancel=(event:Event)=>{
      const target=event.target instanceof Element?event.target:null
      const viewKey=event instanceof KeyboardEvent&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home',' ','h','H','+','-','0'].includes(event.key)&&!target?.closest('input,textarea,select,[contenteditable=true],.forge-modal')
      if(target?.closest('.canvas-stage-scroll')||viewKey)invalidateLocation()
    }
    document.addEventListener('pointerdown',cancel,true);document.addEventListener('wheel',cancel,true);document.addEventListener('keydown',cancel,true)
    return()=>{document.removeEventListener('pointerdown',cancel,true);document.removeEventListener('wheel',cancel,true);document.removeEventListener('keydown',cancel,true)}
  },[locationScope])
  function beginLocationIntent(){invalidateLocation();return {epoch:viewEpoch.current,scope:locationScope}}
  function requestLocation(intent:LocationIntent|null){
    if(intent&&alive.current&&intent.scope===scopeRef.current&&intent.epoch===viewEpoch.current)setLocation(intent)
  }
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;viewEpoch.current++;locationFrames.current?.abort()}},[locationScope])
  async function prepareWorkflowEdit(){
    if(canvas.isSavePending())throw Error('请先等待画布保存。')
    return data.document.revision
  }
  async function workflowSaved(){await canvas.refreshConnections();canvas.retryWorkflowBindings()}
  const nodes=useProjectWorkflowNodes({data,port:saved?canvas.connectionPort:null,canEdit:saved,authEpoch,prepare:prepareWorkflowEdit,refreshCanvas:workflowSaved})
  async function prepareOutput(target?:CanvasOutput){
    if(target)executionIntents.current.set(target.id,beginLocationIntent())
    return nodes.prepareExecution(target)
  }
  useEffect(()=>{
    const intent=location
    if(!intent||intent.scope!==locationScope||intent.epoch!==viewEpoch.current)return
    const output=nodes.outputs.find(item=>intent.outputId?item.id===intent.outputId:intent.definitionId?item.definitionId===intent.definitionId:true)
    if(!output||!canvas.objects.some(object=>object.id===output.objectId))return
    const controller=new AbortController();locationFrames.current=controller
    const cancel=deferWorkflowLocation(controller.signal,()=>{
      if(alive.current&&intent.scope===scopeRef.current&&intent.epoch===viewEpoch.current){
        workflowLocationRef.current?.([output.objectId]);setLocation(current=>current===intent?null:current)
      }
    })
    return ()=>{controller.abort();cancel()}
  },[location,locationScope,nodes.outputs,canvas.objects])
  const [projection,setProjection]=useState<RunDetail|null>(null)
  const scope=`draft-${id}`
  const pending=readDirectorSubmission(actorId,scope)
  const pendingNew=pending&&!pending.conversationId?pending:null
  const [conversation,setConversation]=useState<DirectorTarget|null>(()=>pendingNew?null:resumeDirectorTarget(actorId,scope))
  const [directorOpen,setDirectorOpen]=useState(Boolean(conversation||pendingNew))
  const [chatRevision,setChatRevision]=useState(0)
  const [prompt,setPrompt]=useState('')
  const [sending,setSending]=useState(false)
  const [referencedObject,setReferencedObject]=useState<ReferencedObject|null>(null)
  const onAgentObjectSelect=useCallback((object:CanvasAgentSelection|null)=>setReferencedObject(previous=>object?{...object,source:'canvas'}:previous?.source==='canvas'?null:previous),[])
  const composerOptions={canvasImages:directorCanvasImages(data.objects),onUploadReferenceImage:saved?(file:File)=>uploadDirectorReference(id,file):undefined,projectId:id,referencedObject,onReference:setReferencedObject,onClearReference:()=>setReferencedObject(null)}
  const [chatError,setChatError]=useState('')
  const sendingRef=useRef(false)
  const directorCanvasActions=useRef<DirectorCanvasActions>(null)
  const [models,setModels]=useState<{text:string|null;image:string|null}|null>(null)
  useEffect(()=>{
    const controller=new AbortController()
    void apiClient.get<NonNullable<typeof models>>(`${draftPath}/agent-models`,controller.signal)
      .then(result=>{if(!controller.signal.aborted)setModels(result)})
      .catch(()=>{if(!controller.signal.aborted)setModels(null)})
    return ()=>controller.abort()
  },[draftPath,authEpoch])
  const updatedAt=data.document.updatedAt
  const chatScope=useMemo(()=>saved?[{id,name,revision:1,role:'owner' as const,updatedAt}]:[],[id,saved,updatedAt])
  const refreshAfterChat=useCallback(()=>{
    if(!canvas.isSavePending())void apiClient.get<ConnectionCanvas>(draftPath).then(next=>{
      if(!canvas.isSavePending())return onSaved(next)
    }).catch(()=>{})
  },[canvas.isSavePending,draftPath,onSaved])
  function openConversation(target:DirectorTarget){
    setReferencedObject(null);setConversation(target)
    setChatRevision(value=>value+1)
  }
  async function sendChat(options:AgentTaskOptions){
    const message=pendingNew?.prompt??prompt.trim()
    if(sendingRef.current||!message)return false
    sendingRef.current=true
    setSending(true)
    setChatError('')
    try{
      if(canvas.isSavePending())throw Error('请先等待画布保存。')
      if(!saved)await directSave.command(()=>apiClient.post(draftPath,{expectedRevision:0,forAgent:true},crypto.randomUUID()))
      const target=await submitDirector(actorId,{...(pendingNew??{...options,productionTask:directorCanvasActions.current?.selectedProductionTask(message)}),projectId:id,canvasId:id,prompt:message},scope)
      setPrompt('')
      openConversation(target)
      return true
    }catch(error){
      setChatError(error instanceof Error?error.message:'发送失败，请重试。')
      return false
    }finally{
      sendingRef.current=false
      setSending(false)
    }
  }
  const history=<DirectorHistory compact projects={chatScope} activeId={conversation?.conversationId}
    refreshKey={chatRevision+authEpoch} onOpen={target=>{
      setReferencedObject(null);setConversation(target)
      setDirectorOpen(true)
      try{rememberDirectorTarget(actorId,target,scope)}catch{/* history still lives on the server */}
    }} onNew={conversation&&!pending?()=>{
      clearDirectorTarget(actorId,scope)
      setReferencedObject(null);setConversation(null)
      setDirectorOpen(true)
    }:undefined}/>
  const director=<div className="server-director-panel" aria-label="Game Director">
    {conversation?<DirectorThread {...composerOptions} canvasActions={directorCanvasActions} commandModels={models} key={conversation.conversationId} active={conversation} userId={actorId} scope={scope}
      compact canWrite onSubmitted={openConversation} onCompleted={refreshAfterChat}/>
      :<div className="canvas-agent-new">
        {chatError?<p className="server-error" role="alert">{chatError}</p>:<p>想在这个草稿里做什么？</p>}
        <AgentComposer {...composerOptions} commandModels={models} pendingOptions={pendingNew}
          label="新对话需求" value={pendingNew?.prompt??prompt} onChange={setPrompt}
          onSend={sendChat} readOnly={Boolean(pendingNew)} generating={sending}
          disabled={sending||!pendingNew&&!prompt.trim()} sendLabel={sending?'发送中…':pendingNew?'重试发送':'发送'}/>
      </div>}
  </div>
  const unavailable=async()=>{throw Error('请在项目中使用此功能。')}
  const importImage:typeof canvas.importImage=async input=>{
    try{
      if(input.objectId||!['image/png','image/jpeg','image/webp'].includes(input.bytes.type)||input.bytes.size>2*1024*1024)
        throw Error('请选择不超过 2 MiB 的 PNG、JPEG 或 WebP 图片。')
      const objectId=crypto.randomUUID(),key=crypto.randomUUID()
      const content=await new Promise<string>((resolve,reject)=>{
        const reader=new FileReader()
        reader.onload=()=>resolve(String(reader.result).split(',')[1]??'')
        reader.onerror=()=>reject(reader.error)
        reader.readAsDataURL(input.bytes)
      })
      const result=await directSave.command(base=>apiClient.post(`${draftPath}/image`,{
        objectId,expectedRevision:base.document.revision,fileName:input.fileName,mediaType:input.bytes.type,content,...(input.position??{x:80,y:80}),
      },key,{timeoutMs:30000}))
      const object=result.canvas.objects.find(candidate=>candidate.id===objectId)
      const materialId=object&&canvasObjectView(object).material?.id
      if(!object||!materialId)throw Error('无法读取已保存的素材。')
      return {ok:true,objectId,materialId,object:canvasObjectView(object)}
    }catch(error){
      return {ok:false,message:error instanceof Error?error.message:'无法保存图片。'}
    }
  }
  const [confirmation,setConfirmation]=useState<DangerAction|null>(null)
  function leave(next:()=>void){
    if(!canvas.isSavePending()){next();return}
    setConfirmation({title:'离开画布？',description:'草稿还有未确认的保存。离开后未保存的内容可能丢失。',confirmLabel:'离开', opener:document.activeElement instanceof HTMLElement?document.activeElement:null,run:async()=>next()})
  }
  const saveLabels={Unsaved:'尚未保存',Creating:'正在创建草稿',Pending:'等待保存',Saving:'正在保存',Saved:'已保存',Error:'保存未确认',Conflict:'版本冲突'}
  return <>{confirmation&&<DangerConfirmation action={confirmation} onClose={()=>setConfirmation(null)}/>}<CanvasWorkspaceView project={{id,name,genre:'',style:''}} onNavigate={()=>leave(onBack)}
    canvas={{...canvas,importImage,connectionPort:saved?canvas.connectionPort:null}}
    server={{workflowLocationRef,error:nodes.error,workflowNodes:saved?{actorId,outputs:nodes.outputs,saving:nodes.saving,prepare:prepareOutput,refresh:nodes.refresh,
      inputTypes:nodes.inputTypes,outputTypes:nodes.outputTypes,addConnectedOutput:nodes.addConnectedOutput,changeInput:nodes.changeInput,changeOutput:nodes.changeOutput,register:nodes.register,
      textDrafts:nodes.textDrafts,inputErrors:nodes.inputErrors,inputTaskStates:nodes.inputTaskStates,setTextDraft:nodes.setTextDraft,trackInputTask:nodes.trackInputTask,catalog:nodes.catalog,onBranch:(outputId,sourceId)=>requestLocation(executionIntents.current.get(sourceId)?{...executionIntents.current.get(sourceId)!,outputId}:null),onOpenAsset}:undefined,onAgentObjectSelect,directorCanvasActions,directDraft:true,canEdit:true,onGeneratedCanvasSaved:onSaved,
      onTextToImage:(objectId,revision)=>requestCanvasTextImage(id,id,objectId,revision),onGenerateImage:unavailable,onRemoveBackground:unavailable,onImageAction:unavailable,
      imageModelControl:null,director,directorHistory:history,openDirector:directorOpen,onDirectorToggle:setDirectorOpen,projection,
      draftStatus:<div className="canvas-direct-status"><span role="status">{saveLabels[canvas.saveState]}</span></div>,
      draftFeedback:(canvas.error||canvas.saveState==='Error'||canvas.saveState==='Conflict')&&<div className="canvas-draft-feedback">
        {canvas.error&&<span role="alert">{canvas.error}</span>}
        {canvas.saveState==='Error'&&<button type="button" onClick={directSave.retry}>重试保存</button>}
        {canvas.saveState==='Conflict'&&<button type="button" onClick={()=>{
          setConfirmation({title:'读取已保存版本？',description:'读取服务端版本将丢弃本页未保存的修改。',confirmLabel:'读取已保存版本',opener:document.activeElement instanceof HTMLElement?document.activeElement:null,run:async()=>{await directSave.discard()}})
        }}>读取已保存版本</button>}
      </div>,
      execution:<>
        {saved&&nodes.outputs.length>0&&<Button type="button" variant="ghost" size="icon-sm" aria-label="定位 Workflow" title="定位 Workflow" onClick={()=>requestLocation({...beginLocationIntent(),definitionId:definitionId??nodes.outputs[0]!.definitionId})}><LocateFixed size={16} aria-hidden="true"/></Button>}
        <CanvasWorkflowEditorButton projectId={id} canvasId={id}
          ready={canvas.saveState==='Unsaved'||canvas.saveState==='Saved'} prepare={async()=>{
            editorIntent.current=beginLocationIntent()
            if(canvas.isSavePending())throw Error('请先等待画布保存。')
            if(saved)return data.document.revision
            const result=await directSave.command(()=>apiClient.post(draftPath,{expectedRevision:0,forAgent:true}))
            return result.canvas.document.revision
          }} onSaved={async workflowId=>{
            const intent=editorIntent.current
            await workflowSaved()
            setDefinitionId(workflowId);requestLocation(intent?{...intent,definitionId:workflowId}:null)
          }}/>
        {saved&&<CanvasExecutionPanel showRunHistory projectId={id} canvasId={id} actorId={actorId} authEpoch={authEpoch}
          revision={data.document.revision} canvasSaved={canvas.saveState==='Saved'} onProjection={setProjection}
          preferredDefinitionId={definitionId??directSave.createdDefinition}
          workflowActions={group=>group?.valid&&!group.updateAvailable?<CanvasWorkflowEditorButton key={group.id}
            projectId={id} canvasId={id} selection={group} ready={canvas.saveState==='Saved'}
            prepare={async()=>{
              editorIntent.current=beginLocationIntent()
              if(canvas.isSavePending())throw Error('请先等待画布保存。')
              return data.document.revision
            }} onSaved={async workflowId=>{
              const intent=editorIntent.current
              await workflowSaved()
              setDefinitionId(workflowId);requestLocation(intent?{...intent,definitionId:workflowId}:null)
            }}/>:null}
          onCanvasProjected={refreshCanvas} onOpenAsset={target=>leave(()=>onOpenAsset(target))}/>}
      </>,
    }}/></>
}

import type {PromotedAsset} from './promotion-intent'
import {useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {apiClient} from '@/api/client'
import {canvasObjectView} from '@/presentation/canvas-mapper'
import type {ConnectionCanvas} from '@/services/workflow/canvas-connections'
import {CanvasWorkspaceView} from '@/components/canvas/CanvasWorkspace'
import {AgentComposer,defaultAgentImageRatio,type GenerationType} from '@/components/canvas/AgentComposer'
import {DirectorHistory,DirectorModelControl,DirectorThread,clearDirectorTarget,readDirectorSubmission,rememberDirectorTarget,resumeDirectorTarget,submitDirector,type DirectorTarget} from './Director'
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
  const [definitionId,setDefinitionId]=useState<string>()
  const refreshCanvas=useCallback(()=>canvas.refreshConnections(),[canvas.refreshConnections])
  const [projection,setProjection]=useState<RunDetail|null>(null)
  const scope=`draft-${id}`
  const pending=readDirectorSubmission(actorId,scope)
  const pendingNew=pending&&!pending.conversationId?pending:null
  const [conversation,setConversation]=useState<DirectorTarget|null>(()=>pendingNew?null:resumeDirectorTarget(actorId,scope))
  const [directorOpen,setDirectorOpen]=useState(Boolean(conversation||pendingNew))
  const [chatRevision,setChatRevision]=useState(0)
  const [prompt,setPrompt]=useState('')
  const [sending,setSending]=useState(false)
  const [chatError,setChatError]=useState('')
  const sendingRef=useRef(false)
  const [generationType,setGenerationType]=useState<GenerationType>('image')
  const [imageCount,setImageCount]=useState<number|undefined>(1)
  const [aspectRatio,setAspectRatio]=useState<string|undefined>(defaultAgentImageRatio)
  const [modelChoice,setModelChoice]=useState('auto')
  const [models,setModels]=useState<Record<GenerationType,string|null>|null>(null)
  useEffect(()=>{
    const controller=new AbortController()
    void apiClient.get<Record<GenerationType,string|null>>(`${draftPath}/agent-models`,controller.signal)
      .then(result=>{if(!controller.signal.aborted)setModels(result)})
      .catch(()=>{if(!controller.signal.aborted)setModels(null)})
    return ()=>controller.abort()
  },[draftPath,authEpoch])
  const configuredModel=models?.[generationType]
  const selectedModel=modelChoice===configuredModel?configuredModel??undefined:undefined
  const composerOptions={
    generationType,onGenerationTypeChange:setGenerationType,imageCount,onImageCountChange:setImageCount,
    aspectRatio,onAspectRatioChange:setAspectRatio,
    modelControl:<DirectorModelControl selectedModel={pending?pending.modelId:selectedModel} configuredModel={configuredModel}
      onChange={setModelChoice} disabled={Boolean(pending)}/>,
  }

  const updatedAt=data.document.updatedAt
  const chatScope=useMemo(()=>saved?[{id,name,revision:1,role:'owner' as const,updatedAt}]:[],[id,saved,updatedAt])
  const refreshAfterChat=useCallback(()=>{
    if(!canvas.isSavePending())void apiClient.get<ConnectionCanvas>(draftPath).then(next=>{
      if(!canvas.isSavePending())return onSaved(next)
    }).catch(()=>{})
  },[canvas.isSavePending,draftPath,onSaved])
  function openConversation(target:DirectorTarget){
    setConversation(target)
    setChatRevision(value=>value+1)
  }
  async function sendChat(){
    const message=pendingNew?.prompt??prompt.trim()
    if(sendingRef.current||!message)return
    sendingRef.current=true
    setSending(true)
    setChatError('')
    try{
      if(canvas.isSavePending())throw Error('请先等待画布保存。')
      if(!saved)await directSave.command(()=>apiClient.post(draftPath,{expectedRevision:0,forAgent:true},crypto.randomUUID()))
      const settings=pendingNew??{
        generationType,modelId:selectedModel,imageCount:generationType==='image'?imageCount:undefined,
        aspectRatio:generationType==='image'?aspectRatio:undefined,
      }
      const target=await submitDirector(actorId,{projectId:id,canvasId:id,prompt:message,
        generationType:settings.generationType,modelId:settings.modelId,imageCount:settings.imageCount,aspectRatio:settings.aspectRatio},scope)
      setPrompt('')
      openConversation(target)
    }catch(error){
      setChatError(error instanceof Error?error.message:'发送失败，请重试。')
    }finally{
      sendingRef.current=false
      setSending(false)
    }
  }
  const history=<DirectorHistory compact projects={chatScope} activeId={conversation?.conversationId}
    refreshKey={chatRevision+authEpoch} onOpen={target=>{
      setConversation(target)
      setDirectorOpen(true)
      try{rememberDirectorTarget(actorId,target,scope)}catch{/* history still lives on the server */}
    }} onNew={conversation&&!pending?()=>{
      clearDirectorTarget(actorId,scope)
      setConversation(null)
      setDirectorOpen(true)
    }:undefined}/>
  const director=<div className="server-director-panel" aria-label="Game Director">
    {conversation?<DirectorThread {...composerOptions} modelId={selectedModel} key={conversation.conversationId} active={conversation} userId={actorId} scope={scope}
      compact canWrite onSubmitted={openConversation} onCompleted={refreshAfterChat}/>
      :<div className="canvas-agent-new">
        {chatError?<p className="server-error" role="alert">{chatError}</p>:<p>想在这个草稿里做什么？</p>}
        <AgentComposer {...composerOptions}
          generationType={pendingNew?pendingNew.generationType:generationType}
          imageCount={pendingNew?pendingNew.imageCount:imageCount}
          aspectRatio={pendingNew?pendingNew.aspectRatio:aspectRatio}
          label="新对话需求" value={pendingNew?.prompt??prompt} onChange={setPrompt}
          onSend={()=>void sendChat()} readOnly={Boolean(pendingNew)}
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
      if(!materialId)throw Error('无法读取已保存的素材。')
      return {ok:true,objectId,materialId}
    }catch(error){
      return {ok:false,message:error instanceof Error?error.message:'无法保存图片。'}
    }
  }
  const canLeave=()=>!canvas.isSavePending()||window.confirm('草稿还有未确认的保存。离开后未保存的内容可能丢失。')
  function leave(){if(canLeave())onBack()}
  const saveLabels={Unsaved:'尚未保存',Creating:'正在创建草稿',Pending:'等待保存',Saving:'正在保存',Saved:'已保存',Error:'保存未确认',Conflict:'版本冲突'}
  return <CanvasWorkspaceView project={{id,name,genre:'',style:''}} onNavigate={leave}
    canvas={{...canvas,importImage,connectionPort:saved?canvas.connectionPort:null}}
    server={{directDraft:true,canEdit:true,onGeneratedCanvasSaved:onSaved,
      onTextToImage:(objectId,revision)=>requestCanvasTextImage(id,id,objectId,revision),onGenerateImage:unavailable,onRemoveBackground:unavailable,onImageAction:unavailable,
      imageModelControl:null,director,directorHistory:history,openDirector:directorOpen,onDirectorToggle:setDirectorOpen,projection,
      draftStatus:<div className="canvas-direct-status"><span role="status">{saveLabels[canvas.saveState]}</span></div>,
      draftFeedback:(canvas.error||canvas.saveState==='Error'||canvas.saveState==='Conflict')&&<div className="canvas-draft-feedback">
        {canvas.error&&<span role="alert">{canvas.error}</span>}
        {canvas.saveState==='Error'&&<button type="button" onClick={directSave.retry}>重试保存</button>}
        {canvas.saveState==='Conflict'&&<button type="button" onClick={()=>{
          if(window.confirm('读取服务端版本将丢弃本页未保存的修改。'))void directSave.discard().catch(()=>{})
        }}>读取已保存版本</button>}
      </div>,
      execution:<>
        <CanvasWorkflowEditorButton projectId={id} canvasId={id}
          ready={canvas.saveState==='Unsaved'||canvas.saveState==='Saved'} prepare={async()=>{
            if(canvas.isSavePending())throw Error('请先等待画布保存。')
            if(saved)return data.document.revision
            const result=await directSave.command(()=>apiClient.post(draftPath,{expectedRevision:0,forAgent:true}))
            return result.canvas.document.revision
          }} onSaved={async workflowId=>{
            await canvas.refreshConnections()
            setDefinitionId(workflowId)
          }}/>
        {saved&&<CanvasExecutionPanel showRunHistory projectId={id} canvasId={id} actorId={actorId} authEpoch={authEpoch}
          revision={data.document.revision} canvasSaved={canvas.saveState==='Saved'} onProjection={setProjection}
          preferredDefinitionId={definitionId??directSave.createdDefinition}
          workflowActions={group=>group?.valid&&!group.updateAvailable?<CanvasWorkflowEditorButton key={group.id}
            projectId={id} canvasId={id} selection={group} ready={canvas.saveState==='Saved'}
            prepare={async()=>{
              if(canvas.isSavePending())throw Error('请先等待画布保存。')
              return data.document.revision
            }} onSaved={async workflowId=>{
              await canvas.refreshConnections()
              setDefinitionId(workflowId)
            }}/>:null}
          onCanvasProjected={refreshCanvas} onOpenAsset={target=>{if(canLeave())onOpenAsset(target)}}/>}
      </>,
    }}/>
}

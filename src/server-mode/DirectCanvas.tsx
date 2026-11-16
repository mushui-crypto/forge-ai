import type {PromotedAsset} from './promotion-intent'
import {useState} from 'react'
import {apiClient} from '@/api/client'
import {canvasObjectView} from '@/presentation/canvas-mapper'
import type {ConnectionCanvas} from '@/services/workflow/canvas-connections'
import {CanvasWorkspaceView} from '@/components/canvas/CanvasWorkspace'
import {CanvasExecutionPanel} from '@/components/canvas/CanvasExecutionPanel'
import type {RunDetail} from '@/services/workflow/canvas-execution'
import {CanvasTextWorkflowForm} from './CanvasTextWorkflowForm'
import {useServerCanvasController} from './useServerCanvasController'

const name='未命名创作'
export function emptyDirectCanvas(id:string):ConnectionCanvas{
  return {document:{id,projectId:id,revision:0,objectIds:[],createdAt:'',updatedAt:''},objects:[]}
}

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
  const [projection,setProjection]=useState<RunDetail|null>(null)
  const unavailable=async()=>{throw Error('请在项目中使用此功能。')}
  const importImage:typeof canvas.importImage=async input=>{
    try{
      if(input.objectId||!['image/png','image/jpeg','image/webp'].includes(input.bytes.type)||input.bytes.size>2*1024*1024)
        throw Error('请选择不超过 2 MiB 的 PNG、JPEG 或 WebP 图片。')
      const objectId=crypto.randomUUID(),key=crypto.randomUUID(),expectedRevision=data.document.revision
      const content=await new Promise<string>((resolve,reject)=>{
        const reader=new FileReader()
        reader.onload=()=>resolve(String(reader.result).split(',')[1]??'')
        reader.onerror=()=>reject(reader.error)
        reader.readAsDataURL(input.bytes)
      })
      const result=await directSave.command(()=>apiClient.post(`${draftPath}/image`,{
        objectId,expectedRevision,fileName:input.fileName,mediaType:input.bytes.type,content,...(input.position??{x:80,y:80}),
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
    server={{directDraft:true,canEdit:true,onGeneratedCanvasSaved:onSaved,onGenerateImage:unavailable,onRemoveBackground:unavailable,onImageAction:unavailable,
      imageModelControl:null,director:null,openDirector:false,projection,
      draftStatus:<div className="canvas-direct-status">
        <span role="status">{saveLabels[canvas.saveState]}</span>
        {canvas.error&&<span role="alert">{canvas.error}</span>}
        {canvas.saveState==='Error'&&<button type="button" onClick={directSave.retry}>重试保存</button>}
        {canvas.saveState==='Conflict'&&<button type="button" onClick={()=>{
          if(window.confirm('读取服务端版本将丢弃本页未保存的修改。'))void directSave.discard().catch(()=>{})
        }}>读取已保存版本</button>}
      </div>,
      execution:<>
        <CanvasTextWorkflowForm key={directSave.createdDefinition??'draft'} projectId={id} canvasId={id} revision={data.document.revision}
          ready={canvas.saveState==='Unsaved'||canvas.saveState==='Saved'} isSavePending={canvas.isSavePending}
          onReload={canvas.refreshConnections} onSaved={async result=>{await onSaved(result.canvas);setDefinitionId(result.definitionId)}}
          initialSave={saved?undefined:async(prompt,key,model)=>{
            const result=await directSave.command(()=>apiClient.post(draftPath,{expectedRevision:0,prompt,...(model?{model}:{})},key))
            if(!result.definitionId)throw Error('无法读取已保存的 Workflow。')
            return {...result,definitionId:result.definitionId}
          }}/>
        {saved&&<CanvasExecutionPanel projectId={id} canvasId={id} actorId={actorId} authEpoch={authEpoch}
          revision={data.document.revision} canvasSaved={canvas.saveState==='Saved'} onProjection={setProjection}
          preferredDefinitionId={definitionId??directSave.createdDefinition} onOpenAsset={target=>{if(canLeave())onOpenAsset(target)}}/>}
      </>,
    }}/>
}

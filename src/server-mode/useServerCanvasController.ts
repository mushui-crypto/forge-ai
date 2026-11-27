import {useDirectCanvasSave} from './useDirectCanvasSave'
import { canvasNodeLifetime, isCanvasGenerationNode } from '@/infrastructure/repository/canvas-generation'
import { readWorkflowBinding } from '@/infrastructure/repository/workflow-binding'
import { canvasResourcePreview, invalidateCanvasResourceCache } from '@/app/service-access/canvas-resources'
import { uploadProjectMaterial } from '@/app/service-access/project-material-upload'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { apiClient, ApiClientError } from '@/api/client'
import { serverConnectionPort } from '@/app/service-access/connection-ports'
import type { useCanvasController } from '@/app/providers/useCanvasController'
import type { ConnectionCanvas } from '@/services/workflow/canvas-connections'
import { canvasObjectInput, canvasObjectView, type CanvasObjectView } from '@/presentation/canvas-mapper'

type Controller = ReturnType<typeof useCanvasController>
const unavailable = async () => ({ ok: false as const, message: '请使用项目中的对应操作。' })

export function requestCanvasTextImage(projectId:string,canvasId:string,objectId:string,expectedRevision:number) {
  return apiClient.post<ConnectionCanvas>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/canvases/${encodeURIComponent(canvasId)}/objects/${encodeURIComponent(objectId)}/text-to-image`,
    {expectedRevision},undefined,{timeoutMs:195_000},
  )
}

export function useServerCanvasController({data,actorId,canEdit,onSaved,direct=false}:{
  data:ConnectionCanvas;actorId:string;canEdit:boolean;direct?:boolean;onSaved:(data?:ConnectionCanvas)=>Promise<void>
}): Controller & {isSavePending:()=>boolean;directSave:ReturnType<typeof useDirectCanvasSave>} {
  const {projectId,id}=data.document
  const path=`/api/v1/projects/${encodeURIComponent(projectId)}` as const
  const route=`${path}/canvases/${encodeURIComponent(id)}` as const
  const [error,setError]=useState('')
  const [saveState,setSaveState]=useState<Controller['saveState']>('Saved')
  const [workflowDefinitions,setDefinitions]=useState<Controller['workflowDefinitions']>([])
  const [workflowBindings,setBindings]=useState<Controller['workflowBindings']>([])
  const canonical=useRef(data)
  const lastOwnSaveRevision=useRef<number|null>(null)
  const queue=useRef(Promise.resolve())
  const blocked=useRef(false)
  const desired=useRef<CanvasObjectView[]|null>(null)
  const pending=useRef(0)
  const objectIdMap=useRef<Record<string,string>>({})
  const active=useRef(true)
  const directSave=useDirectCanvasSave(direct,data,onSaved)
  const regularSavePending=useCallback(()=>pending.current>0,[])
  const isSavePending=direct?directSave.dirty:regularSavePending
  useEffect(()=>{active.current=true;return()=>{active.current=false}},[])
  useEffect(()=>{
    if(data.document.revision>=canonical.current.document.revision)canonical.current=data
  },[data])
  const [previews,setPreviews]=useState<Record<string,string>>({})
  const objects=useMemo(()=>data.document.objectIds.flatMap(id=>{
    const object=data.objects.find(item=>item.id===id)
    if(!object)return []
    const view=canvasObjectView(object)
    if(view.material&&previews[view.material.id])return [{...view,image:previews[view.material.id],materialStatus:'ready' as const}]
    return [view]
  }),[data,previews])
  useEffect(()=>{
    const controller=new AbortController()
    const refs=new Map(data.objects.flatMap(object=>{
      const ref=canvasObjectView(object).material
      return ref?.mediaType?.startsWith('image/')?[[ref.id,{ref,source:object.content}] as const]:[]
    }))
    for(const [id,{ref,source}] of refs){
      const load=async()=>{
        const output=source&&typeof source==='object'&&!Array.isArray(source)?source.workflowOutput:null
        try{
          const url=await canvasResourcePreview(projectId,ref,controller.signal)
          if(output&&!controller.signal.aborted){
            const image=new Image()
            image.src=url
            await image.decode()
          }
          return url
        }catch(error){
          if(controller.signal.aborted||!output||typeof output!=='object'||Array.isArray(output)||
            typeof output.executionId!=='string'||typeof output.outputId!=='string')throw error
          const executionId=encodeURIComponent(output.executionId),outputId=encodeURIComponent(output.outputId)
          const result=await apiClient.get<{content?:string;mediaType:string}>(
            `${path}/workflows/executions/${executionId}/outputs/${outputId}/content?preview=true`,controller.signal)
          if(result.mediaType!=='image/webp'||!result.content)throw error
          return `data:image/webp;base64,${result.content}`
        }
      }
      void load().then(url=>{
        if(!controller.signal.aborted)setPreviews(current=>({...current,[id]:url}))
      }).catch(()=>{})
    }
    return ()=>controller.abort()
  },[data,path,projectId])
  const port=useMemo(()=>serverConnectionPort(projectId,id,actorId,canEdit,!direct),[projectId,id,actorId,canEdit,direct])
  const [workflowBindingError,setWorkflowBindingError]=useState('')
  const [bindingRefresh,setBindingRefresh]=useState(0)
  const hasWorkflowBindings=useMemo(()=>data.objects.some(object=>Boolean(readWorkflowBinding(object))),[data.objects])
  useEffect(()=>{
    if(!data.document.revision)return
    const controller=new AbortController()
    setWorkflowBindingError('')
    void Promise.all([
      apiClient.get<{definitions:Controller['workflowDefinitions']}>(`${path}/workflows/definitions`,controller.signal),
      hasWorkflowBindings
        ?apiClient.get<{bindings:Controller['workflowBindings']}>(`${route}/workflow-bindings`,controller.signal)
        :Promise.resolve({bindings:[] as Controller['workflowBindings']}),
    ]).then(([definitions,bindings])=>{
      if(controller.signal.aborted)return
      setDefinitions(definitions.definitions.filter(item=>Array.isArray(item.nodes)))
      setBindings(bindings.bindings)
    }).catch(reason=>{
      if(!controller.signal.aborted)setWorkflowBindingError(reason instanceof Error?reason.message:'读取 Workflow 节点失败。')
    })
    return ()=>controller.abort()
  },[path,route,data.document.revision,hasWorkflowBindings,bindingRefresh])

  const load=useCallback(async()=>{
    await queue.current
    await onSaved()
    if(active.current){blocked.current=false;desired.current=null;setError('');setSaveState('Saved')}
  },[onSaved])
  const persist:Controller['persist']=(next,intent='edit')=>{
    if(!canEdit||blocked.current)return
    const previous=desired.current??objects
    const withIds=next.map(item=>{
      if(!item.id.startsWith('draft:'))return item
      const savedId=objectIdMap.current[item.id]??crypto.randomUUID()
      objectIdMap.current[item.id]=savedId
      return {...item,id:savedId}
    })
    const normalized=withIds.map(item=>item.parentId&&objectIdMap.current[item.parentId]?{...item,parentId:objectIdMap.current[item.parentId]}:item)
    if(direct){directSave.persist(normalized);return}
    desired.current=normalized
    const wanted=new Set(normalized.map(item=>item.id))
    const deleteIds=previous.filter(item=>!wanted.has(item.id)).map(item=>item.id)
    const byId=new Map(previous.map(item=>[item.id,item]))
    const upsert=normalized.filter(item=>JSON.stringify(byId.get(item.id))!==JSON.stringify(item))
      .map(item=>({...canvasObjectInput(item),id:item.id,projectId,documentId:id,revision:1}))
    const previousIds=previous.map(item=>item.id)
    const objectIds=normalized.map(item=>item.id)
    const reordered=JSON.stringify(previousIds.filter(id=>wanted.has(id)))!==JSON.stringify(objectIds.filter(id=>byId.has(id)))
    if(!upsert.length&&!deleteIds.length&&!reordered)return
    const currentRevision=canonical.current.document.revision
    // A save response can reach the queue before its Canvas props commit.
    if(!pending.current&&currentRevision!==data.document.revision&&currentRevision!==lastOwnSaveRevision.current){
      blocked.current=true;setError('画布已更新，请重新读取。');setSaveState('Conflict');return
    }
    pending.current++
    setSaveState('Saving')
    queue.current=queue.current.then(async()=>{
      try{
        if(!active.current||blocked.current)return
        const base=canonical.current
        const save=(revision:number,updates=upsert)=>apiClient.patch<ConnectionCanvas>(route,{
          expectedRevision:revision,upsert:updates,deleteIds,objectIds,
        })
        let result:ConnectionCanvas
        try{result=await save(base.document.revision)}
        catch(reason){
          if(intent==='history'||!(reason instanceof ApiClientError)||reason.status!==409)throw reason
          const fresh=await apiClient.get<ConnectionCanvas>(route)
          if(JSON.stringify(base.document.objectIds)!==JSON.stringify(fresh.document.objectIds))throw reason
          const oldObjects=new Map(base.objects.map(object=>[object.id,object]))
          const newObjects=new Map(fresh.objects.map(object=>[object.id,object]))
          const published=new Set<string>()
          for(const object of fresh.objects){
            const old=oldObjects.get(object.id)
            if(!old)throw reason
            if(old.revision===object.revision)continue
            if(!isCanvasGenerationNode(object.content)||object.source.kind!=='task'||object.source.taskRunId===old.source.taskRunId||
              canvasNodeLifetime(object.content)!==canvasNodeLifetime(old.content))throw reason
            published.add(object.id)
          }
          if(!published.size)throw reason
          const rebased=upsert.map(update=>{
            if(!published.has(update.id))return update
            const old=oldObjects.get(update.id)!,latest=newObjects.get(update.id)!
            const oldView=canvasObjectView(old),edited=normalized.find(item=>item.id===update.id)
            const fields=(view:CanvasObjectView)=>({...view,x:0,y:0,width:0,height:0,image:undefined,materialStatus:undefined})
            if(!edited||JSON.stringify(fields(oldView))!==JSON.stringify(fields(edited)))throw reason
            return {...latest,position:update.position,size:update.size}
          })
          result=await save(fresh.document.revision,rebased)
        }
        if(!active.current)return
        canonical.current=result
        lastOwnSaveRevision.current=result.document.revision
        if(pending.current===1){
          await onSaved(result)
          if(active.current&&pending.current===1){
            desired.current=null
            setSaveState('Saved')
          }
        }
      }catch(reason){
        if(!active.current)return
        blocked.current=true
        setError(reason instanceof Error?reason.message:'保存画布失败。')
        setSaveState(reason instanceof ApiClientError&&reason.status===409?'Conflict':'Error')
      }finally{pending.current--}
    })
  }
  async function binding(objectId:string,input?:{workflowDefinitionId:string;definitionRevision:number;nodeId:string}){
    await queue.current
    try{
      const url=`${route}/workflow-bindings/${encodeURIComponent(objectId)}` as const
      const expectedRevision=canonical.current.document.revision
      const result=input?await apiClient.post<ConnectionCanvas>(url,{...input,expectedRevision}):await apiClient.delete<ConnectionCanvas>(url,{expectedRevision})
      if(active.current){canonical.current=result;await onSaved(result)}
      return {ok:true as const}
    }catch(reason){return {ok:false as const,message:reason instanceof Error?reason.message:'绑定操作失败。'}}
  }
  const importImage:Controller['importImage']=async({bytes,fileName,objectId,position})=>{
    if(!canEdit||direct||objectId||blocked.current||pending.current)return {ok:false,message:'请先等待画布保存。'}
    pending.current++
    setSaveState('Saving')
    const work=queue.current.then(async()=>{
      try{
        const idempotencyKey=crypto.randomUUID()
        const material=await uploadProjectMaterial(path,bytes,fileName||'图片素材',idempotencyKey)
        if(!active.current)throw new Error('画布已关闭，上传的图片已保留在项目素材中。')
        const objectId=crypto.randomUUID()
        const upsert=[{...canvasObjectInput({
          id:objectId,name:fileName?.replace(/\.[^.]+$/,'')||'图片素材',caption:fileName||'',group:'reference',
          x:position?.x??0,y:position?.y??0,width:260,height:190,opacity:100,
          material:{id:material.materialId,uri:material.uri,mediaType:material.mediaType,mock:material.mock},
        }),id:objectId,projectId,documentId:id,revision:1}]
        const save=(base:ConnectionCanvas)=>apiClient.patch<ConnectionCanvas>(route,{
          expectedRevision:base.document.revision,upsert,deleteIds:[],objectIds:[...base.document.objectIds,objectId],
        },idempotencyKey)
        let saved:ConnectionCanvas
        try{saved=await save(canonical.current)}
        catch(reason){
          if(!(reason instanceof ApiClientError)||!(reason.status===409||reason.retryable||reason.code==='INVALID_RESPONSE'))throw reason
          const fresh=await apiClient.get<ConnectionCanvas>(route)
          saved=fresh.document.objectIds.includes(objectId)?fresh:await save(fresh)
        }
        if(active.current){
          canonical.current=saved
          lastOwnSaveRevision.current=saved.document.revision
          await onSaved(saved)
        }
        return {ok:true as const,objectId,materialId:material.materialId}
      }catch(reason){
        return {ok:false as const,message:reason instanceof Error?reason.message:'导入图片失败。'}
      }finally{
        pending.current--
        if(active.current&&!pending.current)setSaveState('Saved')
      }
    })
    queue.current=work.then(()=>{})
    return work
  }
  const assetAttempt=useRef<{payload:string;key:string;materialId?:string;uploadId?:string;uploaded?:boolean}|null>(null)
  const saveAsset:Controller['saveAsset']=async({objectId,name,type,target,category})=>{
    await queue.current
    const object=canonical.current.objects.find(item=>item.id===objectId)
    const layer=object&&canvasObjectView(object)
    const text=layer?.material?undefined:layer?.text
    if(!canEdit||!object||(!layer?.material&&!text?.trim())||target!=='new')return {ok:false,message:'请选择已保存且有内容的图片或文本。'}
    const source=object.source.kind==='task'?{kind:'task',taskId:object.source.taskId,taskRunId:object.source.taskRunId}:{kind:'manual'}
    const payload=JSON.stringify([path,objectId,name,type,category,layer?.material?.id,text,source])
    const attempt=assetAttempt.current?.payload===payload?assetAttempt.current:{payload,key:`canvas-asset:${crypto.randomUUID()}`}
    assetAttempt.current=attempt
    try{
      let materialId=layer?.material?.id??attempt.materialId
      if(!materialId&&text!==undefined){
        const bytes=new Blob([text],{type:'text/plain'})
        if(!attempt.uploaded){
          const upload=attempt.uploadId
            ?{...await apiClient.post<{uploadUrl:string;headers:Record<string,string>}>(`${path}/storage/uploads/${encodeURIComponent(attempt.uploadId)}/retry`,{}),uploadId:attempt.uploadId}
            :await apiClient.post<{uploadId:string;uploadUrl:string;headers:Record<string,string>}>(`${path}/storage/uploads`,{
              fileName:'canvas-text.txt',mediaType:'text/plain',sizeBytes:bytes.size,
            })
          attempt.uploadId=upload.uploadId
          const response=await fetch(upload.uploadUrl,{method:'PUT',headers:upload.headers,body:bytes})
          if(!response.ok&&response.status!==412)throw new Error('上传文本素材失败，请重试。')
          attempt.uploaded=true
        }
        const {material}=await apiClient.post<{material:{materialId:string}}>(`${path}/storage/uploads/${encodeURIComponent(attempt.uploadId!)}/complete`,{})
        materialId=attempt.materialId=material.materialId
      }
      const result=await apiClient.post<{asset:{id:string};version:{id:string}}>(`${path}/assets`,{
        name,type,materialId,source,...(category?{tags:[`category:${category}`]}:{}),
        specification:{usage:'画布素材',visualStyle:'',target:{width:null,height:null,format:null,engine:null},constraints:[],referenceAssetIds:[]},
      },attempt.key)
      invalidateCanvasResourceCache(projectId)
      assetAttempt.current=null
      return {ok:true,assetId:result.asset.id,versionId:result.version.id}
    }catch(reason){
      if(!attempt.materialId&&reason instanceof ApiClientError&&
        ([404,410,422].includes(reason.status)||reason.code==='UPLOAD_STATE')){
        attempt.uploadId=undefined
        attempt.uploaded=false
      }
      return {ok:false,message:reason instanceof Error?reason.message:'保存资产失败。'}
    }
  }
  return {
    document:data.document,isSavePending,directSave,objects,status:'ready',error:direct?directSave.error:error,saveState:direct?directSave.status:saveState,load,persist,readyProjectId:projectId,
    connectionPort:port,refreshConnections:load,workflowDefinitions,workflowBindings,workflowBindingError,retryWorkflowBindings:()=>setBindingRefresh(value=>value+1),objectIdMap:objectIdMap.current,
    bindWorkflowNode:({objectId,...input})=>binding(objectId,input),unbindWorkflowNode:objectId=>binding(objectId),
    async trashResource(assetId){
      if(!canEdit)throw new Error('当前账号无法删除资源。')
      const assetRoute=`${path}/assets/${encodeURIComponent(assetId)}` as const
      const {asset}=await apiClient.get<{asset:{revision:number;deletedAt?:string|null}}>(assetRoute)
      if(!asset.deletedAt){await apiClient.delete(assetRoute,{expectedRevision:asset.revision});invalidateCanvasResourceCache(projectId)}
    },
    materials:[],agentTasks:[],recoveryWarning:'',
    recovery:{projectId:'',phase:'idle',revision:0,recovered:0,failures:[],retry:()=>{},retainAgentAsset:async()=>{}},
    add:()=>'',addMaterialReference:()=>'',importImage,saveAsset,
    submitAgentTask:unavailable,placeAgentOutput:unavailable,
    generateGame:async()=>({ok:false,error:{code:'VALIDATION_ERROR',message:'请使用 Game Director。',retryable:false}}),
  }
}

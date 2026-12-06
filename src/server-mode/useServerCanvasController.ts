import {same} from '../shared/value-identity.ts'
import {useDirectCanvasSave} from './useDirectCanvasSave'
import {canvasChanges,publishedGeometryRebase} from './canvas-save-changes'
import { readWorkflowBinding,withWorkflowBinding } from '@/infrastructure/repository/workflow-binding'
import { canvasResourcePreview, invalidateCanvasResourceCache } from '@/app/service-access/canvas-resources'
import { uploadProjectMaterial } from '@/app/service-access/project-material-upload'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { apiClient, ApiClientError } from '@/api/client'
import { serverConnectionPort } from '@/app/service-access/connection-ports'
import type { useCanvasController } from '@/app/providers/useCanvasController'
import type { ConnectionCanvas } from '@/services/workflow/canvas-connections'
import { canvasObjectInput, canvasObjectView, resolveSnapshotIds, type CanvasObjectView } from '@/presentation/canvas-mapper'

type Controller = ReturnType<typeof useCanvasController>
type Rebase=(snapshot:CanvasObjectView[])=>CanvasObjectView[]
type PendingPatch={
  changes:NonNullable<ReturnType<typeof canvasChanges>>
  key:string
  publicationBase?:{canvas:ConnectionCanvas;objects:CanvasObjectView[]}
}
const unavailable = async () => ({ ok: false as const, message: '请使用项目中的对应操作。' })

// Imports append objects and bindings only change workflowBinding. Fold either into edits
// made while that command was ahead of the save queue. A conflicting reload requires review.
function commandChanges(start:ConnectionCanvas,confirmed:ConnectionCanvas){
  if(start.document.revision===confirmed.document.revision)return (objects:CanvasObjectView[])=>objects
  const conflict=()=>new ApiClientError({status:409,code:'REVISION_CONFLICT',message:'画布已更新，请重新读取。'})
  const previous=new Map(start.objects.map(object=>[object.id,object]))
  const added=confirmed.objects.filter(object=>!previous.has(object.id)).map(object=>canvasObjectView(object))
  if(!same(confirmed.document.objectIds.filter(id=>previous.has(id)),start.document.objectIds))throw conflict()
  const bindings=new Map<string,ReturnType<typeof readWorkflowBinding>>()
  for(const object of confirmed.objects){
    const old=previous.get(object.id)
    if(!old||old.revision===object.revision)continue
    const binding=readWorkflowBinding(object)
    if(!same({...withWorkflowBinding(old,binding),revision:object.revision},object))throw conflict()
    bindings.set(object.id,binding)
  }
  return (objects:CanvasObjectView[])=>{
    const ids=new Set(objects.map(object=>object.id))
    return objects.map(object=>{
      if(!bindings.has(object.id))return object
      const content=object.domainContent
      const domainContent=content&&typeof content==='object'&&!Array.isArray(content)?{...content}:{}
      const binding=bindings.get(object.id)
      if(binding)domainContent.workflowBinding={...binding}
      else delete domainContent.workflowBinding
      return {...object,domainContent}
    }).concat(added.filter(object=>!ids.has(object.id)))
  }
}

export function requestCanvasTextImage(projectId:string,canvasId:string,objectId:string,expectedRevision:number) {
  return apiClient.post<ConnectionCanvas>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/canvases/${encodeURIComponent(canvasId)}/objects/${encodeURIComponent(objectId)}/text-to-image`,
    {expectedRevision},undefined,{timeoutMs:195_000},
  )
}

export function useServerCanvasController({data,actorId,canEdit,onSaved,direct=false}:{
  data:ConnectionCanvas;actorId:string;canEdit:boolean;direct?:boolean;onSaved:(data?:ConnectionCanvas)=>Promise<void>
}): Controller & {
  prepareWorkflowEdit:()=>Promise<number>
  refreshAfterWorkflowSave:()=>Promise<void>
  isSavePending:()=>boolean
  retrySave?:()=>void
  discardChanges?:()=>Promise<boolean>
  directSave:ReturnType<typeof useDirectCanvasSave>
} {
  const {projectId,id}=data.document
  const path=`/api/v1/projects/${encodeURIComponent(projectId)}` as const
  const route=`${path}/canvases/${encodeURIComponent(id)}` as const
  const [error,setError]=useState('')
  const [saveState,setSaveState]=useState<Controller['saveState']>('Saved')
  const [workflowDefinitions,setDefinitions]=useState<Controller['workflowDefinitions']>([])
  const [workflowBindings,setBindings]=useState<Controller['workflowBindings']>([])
  const canonical=useRef(data)
  const lastOwnSaveRevision=useRef<number|null>(null)
  const queue=useRef<Promise<void>|null>(null)
  const enqueue=useCallback(<T,>(work:()=>Promise<T>)=>{
    const result=queue.current?queue.current.then(work):work()
    const tail=result.then(()=>{},()=>{}).finally(()=>{if(queue.current===tail)queue.current=null})
    queue.current=tail
    return result
  },[])
  const blocked=useRef(false)
  const latest=useRef<{objects:CanvasObjectView[];hasHistoryIntent:boolean}|null>(null)
  const inFlight=useRef(false)
  const pendingPatch=useRef<PendingPatch|null>(null)
  const rebases=useRef<Rebase[]>([])
  const [retryable,setRetryable]=useState(false)
  const commandCount=useRef(0)
  const objectIdMap=useRef<Record<string,string>>({})
  const active=useRef(true)
  const directSave=useDirectCanvasSave(direct,data,onSaved)
  const regularSavePending=useCallback(()=>Boolean(inFlight.current||latest.current||pendingPatch.current||blocked.current),[])
  const canvasBusy=useCallback(()=>regularSavePending()||commandCount.current>0,[regularSavePending])
  const isSavePending=direct?directSave.dirty:canvasBusy
  useEffect(()=>{active.current=true;return()=>{active.current=false}},[])
  useEffect(()=>{
    if(!regularSavePending()&&data.document.revision>=canonical.current.document.revision)canonical.current=data
  },[data,regularSavePending,saveState])
  useEffect(()=>{
    if(direct)return
    const warn=(event:BeforeUnloadEvent)=>{
      if(!regularSavePending())return
      event.preventDefault()
      event.returnValue=''
    }
    window.addEventListener('beforeunload',warn)
    return ()=>window.removeEventListener('beforeunload',warn)
  },[direct,regularSavePending])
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

  // Reads and mutations that depend on a confirmed revision share the same queue as PATCH.
  const runCommand=useCallback(<T,>(work:()=>Promise<T>)=>{
    commandCount.current++
    if(!blocked.current)setSaveState('Saving')
    return enqueue(async()=>{
      try{return await work()}
      finally{
        commandCount.current--
        if(active.current&&!blocked.current&&!canvasBusy())setSaveState('Saved')
      }
    })
  },[enqueue,canvasBusy])
  const readCanvas=useCallback((discard:boolean)=>runCommand(async()=>{
    if(!active.current||blocked.current&&!discard)return false
    if(direct){await onSaved();return true}
    if(discard)setSaveState('Saving')
    try{
      const fresh=await apiClient.get<ConnectionCanvas>(route)
      if(!active.current)return false
      await onSaved(fresh)
      canonical.current=fresh
      if(discard){
        latest.current=null
        pendingPatch.current=null
        rebases.current=[]
        setRetryable(false)
      }
      blocked.current=false
      setError('')
      return true
    }catch(reason){
      if(active.current){blocked.current=true;setError(reason instanceof Error?reason.message:'读取画布失败。');setSaveState('Error')}
      return false
    }
  }),[runCommand,direct,route,onSaved])
  const load=useCallback(async()=>{await readCanvas(false)},[readCanvas])

  async function prepareWorkflowEdit(){
    if(isSavePending())throw Error('请先等待画布保存。')
    return data.document.revision
  }
  function retryWorkflowBindings(){setBindingRefresh(value=>value+1)}
  async function refreshAfterWorkflowSave(){
    if(await readCanvas(false)&&active.current)retryWorkflowBindings()
  }

  async function patchWithRetry(request:PendingPatch){
    const send=()=>apiClient.patch<ConnectionCanvas>(route,request.changes,request.key)
    try{return await send()}
    catch(reason){
      if(!active.current||!(reason instanceof ApiClientError)||!reason.retryable||reason.status===409)throw reason
      return send()
    }
  }
  async function sendPatch(request:PendingPatch){
    try{return await patchWithRetry(request)}
    catch(reason){
      if(!request.publicationBase||!(reason instanceof ApiClientError)||reason.status!==409)throw reason
      const fresh=await apiClient.get<ConnectionCanvas>(route)
      const {canvas,objects}=request.publicationBase
      const rebase=publishedGeometryRebase(canvas,fresh,reason)
      const changes=canvasChanges(fresh,rebase(objects))
      rebases.current.push(rebase)
      if(!changes)return fresh
      const retry={changes,key:crypto.randomUUID()}
      pendingPatch.current=retry
      return patchWithRetry(retry)
    }
  }
  async function drainSaves(start?:ConnectionCanvas){
    try{
      if(blocked.current)return
      if(start)rebases.current=[commandChanges(start,canonical.current)]
      do{
        while(active.current&&(pendingPatch.current||latest.current)){
          if(!pendingPatch.current&&latest.current){
            const target=latest.current
            const base=canonical.current
            const objects=rebases.current.reduce((snapshot,rebase)=>rebase(snapshot),target.objects)
            const changes=canvasChanges(base,objects)
            latest.current=null
            if(!changes)continue
            pendingPatch.current={changes,key:crypto.randomUUID(),publicationBase:target.hasHistoryIntent?undefined:{canvas:base,objects}}
          }
          const result=await sendPatch(pendingPatch.current!)
          if(!active.current)return
          pendingPatch.current=null
          canonical.current=result
          lastOwnSaveRevision.current=result.document.revision
        }
        if(!active.current)return
        await onSaved(canonical.current)
      }while(active.current&&latest.current)
      rebases.current=[]
      if(active.current&&!commandCount.current)setSaveState('Saved')
    }catch(reason){
      if(!active.current)return
      blocked.current=true
      const conflict=reason instanceof ApiClientError&&reason.status===409
      setRetryable(!conflict&&reason instanceof ApiClientError&&(reason.retryable||reason.code==='INVALID_RESPONSE'))
      setError(reason instanceof Error?reason.message:'保存画布失败。')
      setSaveState(conflict?'Conflict':'Error')
    }finally{inFlight.current=false}
  }
  function retrySave(){
    if(!retryable||inFlight.current||commandCount.current)return
    blocked.current=false
    inFlight.current=true
    setRetryable(false)
    setError('')
    setSaveState('Saving')
    void enqueue(()=>drainSaves())
  }
  const persist:Controller['persist']=(next,intent='edit')=>{
    if(!canEdit||blocked.current)return
    for(const item of next){
      if(item.id.startsWith('draft:'))objectIdMap.current[item.id]??=crypto.randomUUID()
    }
    const normalized=resolveSnapshotIds(next,objectIdMap.current)
    if(direct){directSave.persist(normalized);return}
    const base=canonical.current
    if(!regularSavePending()&&base.document.revision!==data.document.revision&&base.document.revision!==lastOwnSaveRevision.current){
      blocked.current=true;setError('画布已更新，请重新读取。');setSaveState('Conflict');return
    }
    latest.current={objects:normalized,hasHistoryIntent:Boolean(latest.current?.hasHistoryIntent||intent==='history')}
    setSaveState('Saving')
    if(!inFlight.current){
      inFlight.current=true
      void enqueue(()=>drainSaves(base))
    }
  }
  function binding(objectId:string,input?:{workflowDefinitionId:string;definitionRevision:number;nodeId:string}){
    return runCommand(async()=>{
      try{
        if(!active.current||blocked.current)throw Error('请先重新读取画布。')
        const url=`${route}/workflow-bindings/${encodeURIComponent(objectId)}` as const
        const expectedRevision=canonical.current.document.revision
        const result=input?await apiClient.post<ConnectionCanvas>(url,{...input,expectedRevision}):await apiClient.delete<ConnectionCanvas>(url,{expectedRevision})
        if(active.current){canonical.current=result;await onSaved(result)}
        return {ok:true as const}
      }catch(reason){return {ok:false as const,message:reason instanceof Error?reason.message:'绑定操作失败。'}}
    })
  }
  const importImage:Controller['importImage']=async({bytes,fileName,objectId,position})=>{
    if(!canEdit||direct||objectId||blocked.current||canvasBusy())return {ok:false,message:'请先等待画布保存。'}
    return runCommand(async()=>{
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
        return {ok:true as const,objectId,materialId:material.materialId,object:canvasObjectView(saved.objects.find(object=>object.id===objectId)!)}
      }catch(reason){
        return {ok:false as const,message:reason instanceof Error?reason.message:'导入图片失败。'}
      }
    })
  }
  const assetAttempt=useRef<{payload:string;key:string;materialId?:string;uploadId?:string;uploaded?:boolean}|null>(null)
  const saveAsset:Controller['saveAsset']=({objectId,name,type,target,category})=>enqueue(async()=>{
    if(!active.current||blocked.current)return {ok:false,message:'请先重新读取画布。'}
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
  })
  return {
    document:data.document,isSavePending,retrySave:!direct&&retryable?retrySave:undefined,discardChanges:direct?undefined:()=>readCanvas(true),directSave,objects,status:'ready',error:direct?directSave.error:error,saveState:direct?directSave.status:saveState,load,persist,readyProjectId:projectId,
    prepareWorkflowEdit,refreshAfterWorkflowSave,connectionPort:port,refreshConnections:load,workflowDefinitions,workflowBindings,workflowBindingError,retryWorkflowBindings,objectIdMap:objectIdMap.current,
    bindWorkflowNode:({objectId,...input})=>binding(objectId,input),unbindWorkflowNode:objectId=>binding(objectId),
    async restoreResource(assetId){
      if(!canEdit)throw new Error('当前账号无法恢复资源。')
      const route=`${path}/assets/${encodeURIComponent(assetId)}` as const
      const {asset}=await apiClient.get<{asset:{revision:number;deletedAt?:string|null}}>(route)
      if(asset.deletedAt)await apiClient.post(`${route}/restore`,{expectedRevision:asset.revision})
      invalidateCanvasResourceCache(projectId)
    },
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

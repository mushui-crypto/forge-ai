import {localConnectionPort} from '../service-access/connection-ports.ts'
import {useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {useServiceAccess} from './ServiceProvider.tsx'
import {useRecovery} from './RecoveryProvider.tsx'
import type {CanvasObjectView} from '../../presentation/canvas-mapper.ts'
import {same} from '../../shared/value-identity.ts'
import {canvasObjectInput,canvasObjectView,resolveSnapshotIds} from '../../presentation/canvas-mapper.ts'
import type {CanvasDocument,CanvasObject,Task,PersistedWorkflowDefinition} from '../../infrastructure/repository/domain.ts'
import type { WorkflowBinding, WorkflowBindingProjection } from '../../infrastructure/repository/workflow-binding.ts'
import type {MaterialRef} from '../../infrastructure/material/material-storage.ts'
import type {AppAccess} from '../bootstrap/runtime.ts'
import {canvasAgentTaskCommand} from '../../presentation/canvas-agent-task.ts'

export type CanvasPersistIntent='edit'|'history'
export type CanvasSaveState='Unsaved'|'Creating'|'Pending'|'Saving'|'Saved'|'Error'|'Conflict'
export type CanvasMaterialChoice={assetId:string;assetName:string;versionId:string;ref:MaterialRef;image:string}
type MaterialView={url:string;status:'ready'|'missing'|'invalid'}
const errorMessage=(error:unknown)=>error&&typeof error==='object'&&'message'in error&&typeof error.message==='string'?error.message:'素材读取失败。'

export function useCanvasController(projectId:string){
 const runtime=useServiceAccess(),recovery=useRecovery(),accessRef=useRef<AppAccess|null>(null)
 const [document,setDocument]=useState<CanvasDocument|null>(null),[objects,setObjects]=useState<CanvasObjectView[]>([]),[status,setStatus]=useState<'loading'|'ready'|'error'>('loading'),[error,setError]=useState(''),[saveState,setSaveState]=useState<CanvasSaveState>('Saved')
 const [agentTasks,setAgentTasks]=useState<{task:Task;run:{id:string;status:string;error:string|null}|null}[]>([]),[objectIdMap,setObjectIdMap]=useState<Record<string,string>>({}),[materials,setMaterials]=useState<CanvasMaterialChoice[]>([]),[readyProjectId,setReadyProjectId]=useState<string|null>(null),[recoveryWarning,setRecoveryWarning]=useState('')
 const [workflowBindingError,setWorkflowBindingError]=useState('')
 const [workflowDefinitions,setWorkflowDefinitions]=useState<PersistedWorkflowDefinition[]>([]),[workflowBindings,setWorkflowBindings]=useState<WorkflowBindingProjection[]>([])
 const documentRef=useRef<CanvasDocument|null>(null),objectsRef=useRef<CanvasObjectView[]>([]),queue=useRef<Promise<void>>(Promise.resolve()),alive=useRef(true),projectRef=useRef(projectId),objectUrls=useRef(new Map<string,string>())
 const loadingUrls=useRef(new Map<string,Promise<MaterialView>>()),urlGeneration=useRef(0)
 const saveAttempt=useRef<{payload:string;key:string;assetRevision?:number;parentVersionId?:string}|null>(null)
 const loadGeneration=useRef(0)
 const queuedHistory=useRef(false)
 const saveSequence=useRef(0),idAliases=useRef<Record<string,string>>({}),saveBlocked=useRef(false)

 const releaseAllUrls=useCallback(()=>{urlGeneration.current++;for(const url of objectUrls.current.values())URL.revokeObjectURL(url);objectUrls.current.clear();loadingUrls.current.clear()},[])
 const materialView=useCallback(async(api:AppAccess,ref:MaterialRef,scopeProjectId:string):Promise<MaterialView>=>{
  const cached=objectUrls.current.get(ref.id);if(cached)return{url:cached,status:'ready'}
  const pending=loadingUrls.current.get(ref.id);if(pending)return pending
  const generation=urlGeneration.current
  const work=(async():Promise<MaterialView>=>{const loaded=await api.asset.getMaterial({projectId:scopeProjectId,ref});if(!loaded.ok)return{url:'',status:loaded.error.code==='CORRUPT_DATA'?'invalid':'missing'};const url=URL.createObjectURL(loaded.value);if(generation!==urlGeneration.current){URL.revokeObjectURL(url);return{url:'',status:'missing'}}objectUrls.current.set(ref.id,url);return{url,status:'ready'}})()
  loadingUrls.current.set(ref.id,work);try{return await work}finally{if(loadingUrls.current.get(ref.id)===work)loadingUrls.current.delete(ref.id)}
 },[])
 const mapObjects=useCallback(async(api:AppAccess,items:CanvasObject[],scopeProjectId:string)=>Promise.all(items.map(async item=>{
  const view=canvasObjectView(item)
  if(!view.material)return view
  const resolved=await materialView(api,view.material,scopeProjectId)
  return canvasObjectView(item,resolved.url||undefined,resolved.status)
 })),[materialView])
 const loadAssetMaterials=useCallback(async(api:AppAccess,scopeProjectId:string):Promise<CanvasMaterialChoice[]>=>{
  const listed=await api.asset.list(scopeProjectId);if(!listed.ok)throw listed.error
  const choices:CanvasMaterialChoice[]=[]
  for(const item of listed.value){
   const detail=await api.asset.details({projectId:scopeProjectId,assetId:item.id});if(!detail.ok)continue
   const version=detail.value.versions.find(value=>value.id===detail.value.asset.currentVersionId);if(!version||!version.material.mediaType?.startsWith('image/'))continue
   const preview=await materialView(api,version.material,scopeProjectId);if(preview.status!=='ready')continue
   choices.push({assetId:item.id,assetName:item.name,versionId:version.id,ref:version.material,image:preview.url})
  }
  return choices
 },[materialView])
 const trimUrls=useCallback((canvasObjects:CanvasObjectView[],choices:CanvasMaterialChoice[])=>{
  const keep=new Set([...canvasObjects.flatMap(item=>item.material?[item.material.id]:[]),...choices.map(item=>item.ref.id)])
  for(const [id,url] of objectUrls.current){if(!keep.has(id)){URL.revokeObjectURL(url);objectUrls.current.delete(id)}}
 },[])

 const load=useCallback(async()=>{
  const generation=++loadGeneration.current
  const stale=()=>generation!==loadGeneration.current||projectRef.current!==projectId
  setStatus('loading');setError('');setRecoveryWarning('');setReadyProjectId(null);setWorkflowDefinitions([]);setWorkflowBindings([])
  if(!projectId){
   releaseAllUrls();documentRef.current=null;objectsRef.current=[]
   setDocument(null);setObjects([]);setMaterials([]);setAgentTasks([]);setObjectIdMap({})
   setSaveState('Saved');setStatus('ready');setReadyProjectId('');return
  }
  try{
   const connected=accessRef.current?{ok:true as const,value:accessRef.current}:await runtime.connectExisting()
   if(stale())return
   if(!connected.ok){setError(connected.error.message);setStatus('error');return}
   accessRef.current=connected.value
   const list=await connected.value.canvas.list(projectId);if(stale())return;if(!list.ok){setError(list.error.message);setStatus('error');return}
   let docId=list.value[0]?.id
   if(!docId){const created=await connected.value.canvas.create({projectId,actorId:'local-user',idempotencyKey:`canvas-document:${projectId}:initial`});if(!created.ok){setError(created.error.message);setStatus('error');return}docId=created.value.id}
   const loaded=await connected.value.canvas.getDocument({projectId,documentId:docId});if(stale())return;if(!loaded.ok){setError(loaded.error.message);setStatus('error');return}
   const [mapped,choices,definitions,bindings]=await Promise.all([mapObjects(connected.value,loaded.value.objects,projectId),loadAssetMaterials(connected.value,projectId),connected.value.workflow.listDefinitions({projectId}),connected.value.canvas.listWorkflowBindings({projectId,documentId:docId})])
   if(stale())return
   const linked=await connected.value.task.list({projectId});if(stale())return
   if(linked.ok){const related=linked.value.items.filter(task=>task.source.kind==='canvas'&&task.source.canvasDocumentId===docId&&!!task.source.canvasObjectId);const withRuns=await Promise.all(related.map(async task=>{if(!task.latestRunId)return{task,run:null};const result=await connected.value.task.run(projectId,task.latestRunId);return{task,run:result.ok?result.value:null}}));if(stale())return;setAgentTasks(withRuns)}
   trimUrls(mapped,choices);saveBlocked.current=false;documentRef.current=loaded.value.document;objectsRef.current=mapped;setDocument(loaded.value.document);setObjects(mapped);setMaterials(choices);setWorkflowDefinitions(definitions.ok?definitions.value.items:[]);setWorkflowBindings(bindings.ok?bindings.value:[]);setWorkflowBindingError(!definitions.ok?definitions.error.message:!bindings.ok?bindings.error.message:'');setSaveState('Saved');setStatus('ready');setReadyProjectId(projectId)
  }catch(cause){if(stale())return;setError(errorMessage(cause)||'画布读取失败，请重试。');setStatus('error')}
 },[loadAssetMaterials,mapObjects,projectId,releaseAllUrls,runtime,trimUrls])

 useEffect(()=>{
  alive.current=true
  if(projectRef.current!==projectId){queuedHistory.current=false;idAliases.current={};releaseAllUrls();projectRef.current=projectId;documentRef.current=null;objectsRef.current=[];setObjects([]);setMaterials([]);setDocument(null);setAgentTasks([]);setObjectIdMap({})}
  void load()
  return()=>{alive.current=false;loadGeneration.current++}
 },[load,projectId,releaseAllUrls])
 useEffect(()=>()=>releaseAllUrls(),[releaseAllUrls])
 const seenRecoveryRevision=useRef(recovery.revision)
 useEffect(()=>{if(recovery.projectId!==projectId||recovery.revision===seenRecoveryRevision.current||status!=='ready'||saveState!=='Saved')return;seenRecoveryRevision.current=recovery.revision;void load()},[recovery.projectId,recovery.revision,projectId,status,saveState,load])

 const persist=useCallback((next:CanvasObjectView[],intent:CanvasPersistIntent='edit')=>{
  if(!projectId){objectsRef.current=next;setObjects(next);setSaveState('Saved');setError('');return}
  if(saveBlocked.current)return
  queuedHistory.current||=intent==='history'
  const sequence=++saveSequence.current
  objectsRef.current=next;setObjects(next);setSaveState('Pending')
  queue.current=queue.current.then(async()=>{
   if(projectRef.current!==projectId||!alive.current||sequence!==saveSequence.current||saveBlocked.current)return
   const hasHistoryIntent=queuedHistory.current
   queuedHistory.current=false
   const api=accessRef.current,docRef=documentRef.current;if(!api||!docRef)return
   setSaveState('Saving')
   try{
    let doc=docRef
    const server=await api.canvas.getDocument({projectId,documentId:doc.id});if(!server.ok)throw server.error
    const canonical=server.value.objects.map(item=>canvasObjectView(item)),byId=new Map(canonical.map(item=>[item.id,item])),domainById=new Map(server.value.objects.map(item=>[item.id,item]))
    const desired=resolveSnapshotIds(next,idAliases.current)
    if(hasHistoryIntent||desired.some(item=>item.container||item.parentId)||canonical.some(item=>item.container||item.parentId)){
     const wanted=new Set(desired.map(item=>item.id))
     const upsert=desired.map(item=>{
      const old=domainById.get(item.id)
      const view=old?canvasObjectView(old):undefined
      const previous=item.domainContent&&typeof item.domainContent==='object'&&!Array.isArray(item.domainContent)?{...item.domainContent}:{}
      const current=view?.domainContent
      // A restored object reads its own binding from the history snapshot.
      if(old||!hasHistoryIntent)delete previous.workflowBinding
      if(current&&typeof current==='object'&&!Array.isArray(current)&&current.workflowBinding)previous.workflowBinding=current.workflowBinding
      const content=item.domainContent===undefined||item.domainContent&&typeof item.domainContent==='object'&&!Array.isArray(item.domainContent)?previous:item.domainContent
      return {...canvasObjectInput({...item,domainContent:content}),id:item.id,projectId,documentId:doc.id,revision:old?.revision??item.revision??1}
     })
     const unchanged=same(desired.map(item=>item.id),server.value.document.objectIds)&&upsert.every((object,i)=>{
      const old=canonical[i]
      return old?.id===object.id&&same(canvasObjectInput(canvasObjectView(object)),canvasObjectInput(old))
     })
     const saved=unchanged?server:await api.canvas.apply({projectId,documentId:doc.id,expectedRevision:doc.revision,actorId:'local-user',idempotencyKey:`canvas-hierarchy:${crypto.randomUUID()}`,change:{upsert,removeObjectIds:canonical.filter(item=>!wanted.has(item.id)).map(item=>item.id)}})
     if(!saved.ok)throw saved.error
     const aliases:Record<string,string>={}
     desired.forEach((item,index)=>{const id=saved.value.document.objectIds[index];if(item.id!==id){idAliases.current[item.id]=id;aliases[item.id]=id}})
     const mapped=await mapObjects(api,saved.value.objects,projectId)
     if(!alive.current||projectRef.current!==projectId)return
     documentRef.current=saved.value.document;setDocument(saved.value.document)
     if(Object.keys(aliases).length)setObjectIdMap(current=>({...current,...aliases}))
     if(sequence===saveSequence.current){trimUrls(mapped,materials);objectsRef.current=mapped;setObjects(mapped);setSaveState('Saved');setError('')}
     return
    }
    for(let i=0;i<desired.length;i++){
     const item=desired[i];if(byId.has(item.id)){const canonical=domainById.get(item.id)!;const content=canonical.content&&typeof canonical.content==='object'&&!Array.isArray(canonical.content)?canonical.content:{};const previous=item.domainContent&&typeof item.domainContent==='object'&&!Array.isArray(item.domainContent)?item.domainContent:{};const rebased={...previous};delete rebased.workflowBinding;if(content.workflowBinding)rebased.workflowBinding=content.workflowBinding;desired[i]={...item,domainContent:rebased};continue}
     const created=await api.canvas.createObject({projectId,documentId:doc.id,expectedRevision:doc.revision,actorId:'local-user',idempotencyKey:`canvas-object:${projectId}:${crypto.randomUUID()}`,object:canvasObjectInput(item)})
     if(!created.ok)throw created.error
     const mapped=canvasObjectView(created.value);desired[i]={...item,id:mapped.id};if(item.id!==mapped.id){idAliases.current[item.id]=mapped.id;setObjectIdMap(current=>({...current,[item.id]:mapped.id}))}doc={...doc,revision:doc.revision+1};byId.set(mapped.id,mapped);domainById.set(mapped.id,created.value)
    }
    const desiredIds=new Set(desired.map(item=>item.id)),removed=canonical.filter(item=>!desiredIds.has(item.id)).map(item=>item.id)
    const beforeOrder=canonical.filter(item=>desiredIds.has(item.id)).map(item=>item.id),afterOrder=desired.filter(item=>canonical.some(old=>old.id===item.id)).map(item=>item.id),reordered=JSON.stringify(beforeOrder)!==JSON.stringify(afterOrder)
    const upsert:CanvasObject[]=desired.filter(item=>{const old=byId.get(item.id);return !!old&&(reordered||JSON.stringify(canvasObjectInput(old))!==JSON.stringify(canvasObjectInput(item)))}).map(item=>{const old=domainById.get(item.id)!;return{...canvasObjectInput(item),id:item.id,projectId,documentId:doc.id,revision:old.revision+1}})
    let savedObjects:CanvasObject[]
    if(upsert.length||removed.length){const saved=await api.canvas.apply({projectId,documentId:doc.id,expectedRevision:doc.revision,actorId:'local-user',idempotencyKey:`canvas-change:${projectId}:${crypto.randomUUID()}`,change:{upsert,removeObjectIds:removed}});if(!saved.ok)throw saved.error;doc=saved.value.document;savedObjects=saved.value.objects}
    else{const refreshed=await api.canvas.getDocument({projectId,documentId:doc.id});if(!refreshed.ok)throw refreshed.error;doc=refreshed.value.document;savedObjects=refreshed.value.objects}
    const mapped=await mapObjects(api,savedObjects,projectId);if(!alive.current||projectRef.current!==projectId)return
    documentRef.current=doc;setDocument(doc);if(sequence===saveSequence.current){trimUrls(mapped,materials);objectsRef.current=mapped;setObjects(mapped);setSaveState('Saved');setError('')}
   }catch(cause){if(!alive.current||projectRef.current!==projectId)return;saveBlocked.current=true;const failure=cause as{code?:string;message?:string};setError(failure.message||'画布保存失败，修改仍保留在当前页面。');setSaveState(failure.code==='REVISION_CONFLICT'?'Conflict':'Error')}
  }).catch(()=>{if(alive.current){setSaveState('Error');setError('画布保存失败，修改仍保留在当前页面。')}})
 },[mapObjects,materials,projectId,trimUrls])

 const importImage=useCallback(async(input:{bytes:Blob;fileName:string|null;objectId?:string|null;position?:{x:number;y:number}})=>{
  const api=accessRef.current,doc=documentRef.current;if(!api||!doc)return{ok:false as const,message:'画布服务尚未就绪。'}
  const replacing=input.objectId?objectsRef.current.find(item=>item.id===input.objectId):undefined
  if(input.objectId&&!replacing)return{ok:false as const,message:'要替换的画布对象已不存在。'}
  const nextView:CanvasObjectView=replacing?{...replacing,image:undefined,caption:input.fileName||replacing.caption,materialStatus:'loading'}:{id:'',name:input.fileName?.replace(/\.[^.]+$/,'')||'图片素材',caption:input.fileName||'本地图片',group:'reference',x:input.position?.x??0,y:input.position?.y??0,width:260,height:190,opacity:100,result:false}
  const result=await api.canvas.importMaterial({projectId,documentId:doc.id,expectedRevision:doc.revision,mode:replacing?'replace':'create',objectId:replacing?.id??null,object:canvasObjectInput(nextView),bytes:input.bytes,fileName:input.fileName,mediaType:input.bytes.type||null,mock:false,actorId:'local-user',idempotencyKey:`canvas-material:${projectId}:${crypto.randomUUID()}`})
  if(!result.ok){if(result.error.recoveryId){setRecoveryWarning('图片已暂存，导入操作等待恢复。');recovery.retry()}return{ok:false as const,message:result.error.message,recoveryId:result.error.recoveryId}}
  const mapped=await mapObjects(api,result.value.objects,projectId);trimUrls(mapped,materials);documentRef.current=result.value.document;objectsRef.current=mapped;setDocument(result.value.document);setObjects(mapped);setSaveState('Saved');setError('');setRecoveryWarning('')
  return{ok:true as const,objectId:result.value.object.id,materialId:result.value.material.id,object:mapped.find(object=>object.id===result.value.object.id)!}
 },[mapObjects,materials,projectId,recovery,trimUrls])

 const addMaterialReference=useCallback((choice:CanvasMaterialChoice,position:{x:number;y:number})=>{
  const id=`draft:${crypto.randomUUID()}`
  persist([...objectsRef.current,{id,name:choice.assetName,caption:'项目资产参考',group:'reference',x:position.x,y:position.y,width:180,height:150,image:choice.image,opacity:100,material:choice.ref,materialStatus:'ready',references:[]}])
  return id
 },[persist])

 const saveAsset=useCallback(async(input:{objectId:string;name:string;type:string;target:string;category?:string})=>{
  const api=accessRef.current,doc=documentRef.current,object=objectsRef.current.find(value=>value.id===input.objectId)
  if(!api||!doc||!object||object.id.startsWith('draft:'))return{ok:false as const,message:'对象尚未保存，请等待后重试。'}
  const text=object.material?undefined:object.text
  if(!object.material&&(!text?.trim()||input.target!=='new'))return{ok:false as const,message:'请选择带内容的文本或带素材的图片。'}
  const payload=JSON.stringify([projectId,doc.id,input,object.material,text]),attempt=saveAttempt.current?.payload===payload?saveAttempt.current:{payload,key:`canvas-asset:${crypto.randomUUID()}`};saveAttempt.current=attempt
  let material=object.material
  if(!material&&text!==undefined){
   const saved=await api.asset.saveMaterial({projectId,actorId:'local-user',idempotencyKey:`${attempt.key}:text`,bytes:new Blob([text],{type:'text/plain'}),fileName:'canvas-text.txt',mediaType:'text/plain',mock:false})
   if(!saved.ok)return{ok:false as const,message:saved.error.message}
   material=saved.value.ref
  }
  if(!material)return{ok:false as const,message:'找不到可保存的素材。'}
  const metadata=await api.asset.getMaterialMetadata({projectId,ref:material});if(!metadata.ok)return{ok:false as const,message:metadata.error.message}
  const source={kind:'canvas' as const,canvasDocumentId:doc.id,canvasObjectId:object.id},base={projectId,actorId:'local-user',idempotencyKey:attempt.key,material,actual:metadata.value.actual,source}
  if(input.target==='new'){
   const saved=await api.asset.create({...base,name:input.name,type:input.type,tags:input.category?[`category:${input.category}`]:undefined,spec:{usage:'画布素材',visualStyle:'',target:{width:null,height:null,format:null,engine:null},constraints:[],referenceAssetIds:[]},independent:true,existingAssetId:null})
   if(!saved.ok)return{ok:false as const,message:saved.error.message}
   saveAttempt.current=null;return{ok:true as const,assetId:saved.value.asset.id,versionId:saved.value.version.id}
  }
  if(attempt.assetRevision===undefined||attempt.parentVersionId===undefined){const existing=await api.asset.details({projectId,assetId:input.target});if(!existing.ok)return{ok:false as const,message:existing.error.message};attempt.assetRevision=existing.value.asset.revision;attempt.parentVersionId=existing.value.asset.currentVersionId}
  const saved=await api.asset.appendVersion({...base,assetId:input.target,expectedRevision:attempt.assetRevision,parentVersionId:attempt.parentVersionId,changeNote:'画布素材'})
  if(!saved.ok)return{ok:false as const,message:saved.error.message}
  saveAttempt.current=null;return{ok:true as const,assetId:saved.value.asset.id,versionId:saved.value.version.id}
 },[projectId])

 const placeAgentOutput=useCallback(async(input:{taskId:string;runId:string;assetId:string;name:string;x:number;y:number})=>{
  const api=accessRef.current,doc=documentRef.current;if(!api||!doc)return{ok:false as const,message:'画布服务尚未就绪。'}
  const existing=objectsRef.current.find(object=>object.domainSource?.taskRunId===input.runId);if(existing)return{ok:true as const,objectId:existing.id}
  const asset=await api.asset.details({projectId,assetId:input.assetId});if(!asset.ok)return{ok:false as const,message:asset.error.message}
  const version=asset.value.versions.find(value=>value.id===asset.value.asset.currentVersionId);if(!version)return{ok:false as const,message:'任务结果版本不存在。'}
  const content:import('../../infrastructure/repository/contract.ts').Json={name:input.name,caption:'Agent Mock 结果',opacity:100,result:true}
  if(version.material.mediaType?.startsWith('image/'))content.material=version.material
  else if(version.material.mediaType?.startsWith('text/')){const blob=await api.asset.getMaterial({projectId,ref:version.material});if(!blob.ok)return{ok:false as const,message:blob.error.message};content.text=(await blob.value.text()).slice(0,2000)}
  const saved=await api.canvas.createObject({projectId,documentId:doc.id,expectedRevision:doc.revision,actorId:'local-user',idempotencyKey:`canvas-agent-output:${input.runId}`,object:{kind:'result',position:{x:input.x,y:input.y},size:{width:240,height:150},content,references:[{assetId:input.assetId,versionId:version.id}],source:{kind:'task',taskId:input.taskId,taskRunId:input.runId}}})
  if(!saved.ok)return{ok:false as const,message:saved.error.message}
  const current=await api.canvas.getDocument({projectId,documentId:doc.id});if(!current.ok)return{ok:false as const,message:current.error.message}
  const mapped=await mapObjects(api,current.value.objects,projectId);documentRef.current=current.value.document;objectsRef.current=mapped;setDocument(current.value.document);setObjects(mapped);setSaveState('Saved');return{ok:true as const,objectId:saved.value.id}
 },[mapObjects,projectId])

 const submitAgentTask=useCallback(async(input:{objectId:string;intent:string;createResult?:boolean})=>{
  const api=accessRef.current;if(!api||!documentRef.current)return{ok:false as const,message:'画布服务尚未就绪。'}
  const object=objectsRef.current.find(value=>value.id===input.objectId);if(!object||object.id.startsWith('draft:'))return{ok:false as const,message:'画布对象尚未保存，请等待保存完成后重试。'}
  const command=canvasAgentTaskCommand({projectId,documentId:documentRef.current.id,object,intent:input.intent}),existing=agentTasks.find(item=>item.task.source.canvasObjectId===object.id&&item.task.intent.split('\n\nCanvasObject context: ')[0]===input.intent.trim())
  if(existing)return{ok:true as const,taskId:existing.task.id,runId:existing.run?.id??existing.task.latestRunId??'pending',status:existing.run?.status??'planning',assetId:null,sourceObjectId:object.id}
  const key=`canvas-agent:${projectId}:${object.id}:${crypto.randomUUID()}`,submitted=await api.agent.submitIntent({...command,actorId:'local-user',idempotencyKey:key})
  if(!submitted.ok)return{ok:false as const,message:submitted.error.message}
  setAgentTasks(old=>[{task:submitted.value.task,run:null},...old.filter(item=>item.task.id!==submitted.value.task.id)])
  const executed=await api.agent.executePlan({projectId,actorId:'local-user',idempotencyKey:`${key}:execute`,taskId:submitted.value.task.id,budget:{source:'canvas',objectId:object.id},createCanvasResult:input.createResult===true})
  if(!executed.ok){const latest=await api.task.get({projectId,taskId:submitted.value.task.id});if(latest.ok){const run=latest.value.task.latestRunId?await api.task.run(projectId,latest.value.task.latestRunId):null;setAgentTasks(old=>[{task:latest.value.task,run:run?.ok?{id:run.value.id,status:run.value.status,error:run.value.error}:null},...old.filter(item=>item.task.id!==latest.value.task.id)])}if(executed.error.recoveryId){setRecoveryWarning('Agent 结果等待恢复，原资产和画布已保留。');recovery.retry()}return{ok:false as const,message:`任务 ${submitted.value.task.id} 已创建，结果需要检查：${executed.error.message}`,taskId:submitted.value.task.id}}
  const formalTask=await api.task.get({projectId,taskId:executed.value.task.id});if(formalTask.ok)setAgentTasks(old=>[{task:formalTask.value.task,run:{id:executed.value.run.id,status:executed.value.run.status,error:executed.value.run.error},...old.filter(item=>item.task.id!==formalTask.value.task.id)}])
  const refreshed=await api.canvas.getDocument({projectId,documentId:documentRef.current!.id});if(refreshed.ok){const mapped=await mapObjects(api,refreshed.value.objects,projectId);documentRef.current=refreshed.value.document;objectsRef.current=mapped;setDocument(refreshed.value.document);setObjects(mapped)}
  return{ok:true as const,taskId:executed.value.task.id,runId:executed.value.run.id,status:executed.value.run.status,assetId:executed.value.assetId,sourceObjectId:object.id}
 },[agentTasks,mapObjects,projectId,recovery])
 const bindWorkflowNode=useCallback(async(input:{objectId:string;workflowDefinitionId:string;definitionRevision:number;nodeId:string})=>{
  const api=accessRef.current,doc=documentRef.current;if(!api||!doc)return{ok:false as const,message:'画布服务尚未就绪。'}
  const binding:WorkflowBinding={workflowDefinitionId:input.workflowDefinitionId,definitionRevision:input.definitionRevision,nodeId:input.nodeId,bindingVersion:1}
  const result=await api.canvas.bindWorkflowNode({projectId,documentId:doc.id,objectId:input.objectId,binding,expectedRevision:doc.revision,actorId:'local-user',idempotencyKey:`canvas-binding:${projectId}:${input.objectId}:${crypto.randomUUID()}`})
  if(!result.ok)return{ok:false as const,message:result.error.message}
  documentRef.current=result.value.document;const mapped=await mapObjects(api,result.value.objects,projectId);objectsRef.current=mapped;setDocument(result.value.document);setObjects(mapped);const bindings=await api.canvas.listWorkflowBindings({projectId,documentId:doc.id});if(bindings.ok)setWorkflowBindings(bindings.value);return{ok:true as const}
 },[mapObjects,projectId])
 const unbindWorkflowNode=useCallback(async(objectId:string)=>{
  const api=accessRef.current,doc=documentRef.current;if(!api||!doc)return{ok:false as const,message:'画布服务尚未就绪。'}
  const result=await api.canvas.unbindWorkflowNode({projectId,documentId:doc.id,objectId,expectedRevision:doc.revision,actorId:'local-user',idempotencyKey:`canvas-unbinding:${projectId}:${objectId}:${crypto.randomUUID()}`});if(!result.ok)return{ok:false as const,message:result.error.message};documentRef.current=result.value.document;const mapped=await mapObjects(api,result.value.objects,projectId);objectsRef.current=mapped;setDocument(result.value.document);setObjects(mapped);setWorkflowBindings(old=>old.filter(item=>item.objectId!==objectId));return{ok:true as const}
 },[mapObjects,projectId])

 const connectionPort=useMemo(()=>accessRef.current&&document?localConnectionPort(accessRef.current,projectId,document.id):null,[projectId,document?.id])
 const refreshConnections=useCallback(async()=>{
  await queue.current
  const api=accessRef.current,doc=documentRef.current,scope=projectId
  if(!api||!doc)return
  const result=await api.canvas.getDocument({projectId:scope,documentId:doc.id});if(!result.ok)throw result.error
  const [mapped,bindings,definitions]=await Promise.all([mapObjects(api,result.value.objects,scope),api.canvas.listWorkflowBindings({projectId:scope,documentId:doc.id}),api.workflow.listDefinitions({projectId:scope})])
  if(!alive.current||projectRef.current!==scope)return
  documentRef.current=result.value.document;objectsRef.current=mapped;setDocument(result.value.document);setObjects(mapped)
  if(bindings.ok)setWorkflowBindings(bindings.value);if(definitions.ok)setWorkflowDefinitions(definitions.value.items)
 },[projectId,mapObjects])
 const add=(object:Omit<CanvasObjectView,'id'|'references'>)=>{const id=`draft:${crypto.randomUUID()}`;persist([...objectsRef.current,{...object,id,references:[]}]);return id}
 const generateGame=useCallback(async(input:{projectId:string;prompt:string;context?:string})=>{
  let api=accessRef.current
  if(!api){const connected=await runtime.connectExisting();if(!connected.ok)return connected;api=connected.value;accessRef.current=api}
  return api.prototype.generateGame(input)
 },[runtime])
 const changeResourceTrash=async(assetId:string,restore=false)=>{
  const api=accessRef.current
  if(!api)throw new Error('资源服务尚未就绪。')
  const detail=await api.asset.details({projectId,assetId})
  if(!detail.ok)throw new Error(detail.error.message)
  if(Boolean(detail.value.asset.deletedAt)===restore){
   const result=await api.asset.changeMetadata({projectId,assetId,expectedRevision:detail.value.asset.revision,action:restore?'restore_asset':'trash',actorId:'local-user',idempotencyKey:crypto.randomUUID()})
   if(!result.ok)throw new Error(result.error.message)
  }
  if(alive.current&&projectRef.current===projectId){if(restore)await load();else setMaterials(items=>items.filter(item=>item.assetId!==assetId))}
 }
 const trashResource=(id:string)=>changeResourceTrash(id)
 const restoreResource=(id:string)=>changeResourceTrash(id,true)

 return{document,objects,status,error,saveState,load,persist,connectionPort,refreshConnections,add,generateGame,submitAgentTask,placeAgentOutput,bindWorkflowNode,unbindWorkflowNode,workflowDefinitions,workflowBindings,workflowBindingError,retryWorkflowBindings:()=>{void load()},agentTasks,objectIdMap,materials,trashResource,restoreResource,importImage,addMaterialReference,saveAsset,readyProjectId,recoveryWarning,recovery}
}

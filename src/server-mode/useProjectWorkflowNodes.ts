import {useCallback,useEffect,useRef,useState} from 'react'
import {apiClient} from '@/api/client'
import {canvasObjectInput,canvasObjectView} from '@/presentation/canvas-mapper'
import type {CanvasOutputRequest} from '@/infrastructure/repository/canvas-generation'
import {readWorkflowBinding} from '@/infrastructure/repository/workflow-binding'
import type {WorkflowDefinitionV2,WorkflowImageInput} from '@/infrastructure/repository/domain'
import type {NodeManifest} from '@/infrastructure/repository/workflow-node-registry'
import type {ConnectionCanvas,ConnectionPort} from '@/services/workflow/canvas-connections'
import {canvasOutputIsActive,createCanvasOutput,listCanvasOutputs,type CanvasOutput,type CanvasOutputType} from '@/services/workflow/canvas-output'
import type {WorkflowInputTaskState} from './workflow-output-readiness'
import {switchInputOutput,switchInputSource} from './workflow-input-draft'
import {imageResolutionManifest,managedOutputManifest} from './workflow-editor-manifests'
import {applyWorkflowTextDrafts,workflowDraftKey,workflowExecutionSources,type WorkflowTextDraft} from './workflow-execution-drafts'
import {nextWorkflowNodeName} from '@/presentation/workflow-node-titles'

type Node=WorkflowDefinitionV2['nodes'][number]
type NodeCatalog={manifests:NodeManifest[];models:Record<CanvasOutputType,string[]> & {vision?:string[]}}
export type CanvasInputChange={type:CanvasOutputType;pendingText?:string}|{text:string}|{image:WorkflowImageInput}

function inputManifest(catalog:NodeCatalog|null,type:CanvasOutputType){
  const id=type==='text'?'asset.text@1':'asset.image@1'
  return catalog?.manifests.filter(item=>item.typeId===id&&item.executable&&item.availability==='available'&&item.inputs.length===0&&
    (type==='text'?item.configSchema.properties.text:item.configSchema.properties.assetId&&item.configSchema.properties.versionId))
    .sort((a,b)=>b.nodeSchemaVersion-a.nodeSchemaVersion)[0]
}

function outputManifest(catalog:NodeCatalog|null,type:CanvasOutputType){
  if(!catalog?.models[type]?.length)return undefined
  return managedOutputManifest(catalog.manifests,type)
}

export function useProjectWorkflowNodes({data,port,canEdit,authEpoch,prepare,refreshCanvas}:{
  data:ConnectionCanvas;port:ConnectionPort|null;canEdit:boolean;authEpoch:number
  prepare:()=>Promise<number>;refreshCanvas:()=>Promise<void>
}){
  const {projectId,id:canvasId,revision}=data.document
  const bindingKey=JSON.stringify(data.objects.flatMap(object=>{
    const binding=readWorkflowBinding(object)
    return binding?[[object.id,binding.workflowDefinitionId,binding.definitionRevision,binding.nodeId].join('/')]:[]
  }).sort())
  const canvasInputRevision=data.objects.some(object=>object.references.some(ref=>ref.workflowInput))
    ?data.document.revision:undefined
  const project=`/api/v1/projects/${encodeURIComponent(projectId)}` as const
  const authoring=`${project}/canvases/${encodeURIComponent(canvasId)}/workflows` as const
  const [catalog,setCatalog]=useState<NodeCatalog|null>(null)
  const [outputs,setOutputs]=useState<CanvasOutput[]>([])
  const [error,setError]=useState('')
  const activeRead=useRef<AbortController|null>(null)
  const authoringLock=useRef(false)
  const [saving,setSaving]=useState(false)
  const [preparing,setPreparing]=useState(false)
  const preparingLock=useRef(false)
  const [inputErrors,setInputErrors]=useState<Record<string,string>>({})
  const [textDrafts,setTextDrafts]=useState<Record<string,WorkflowTextDraft>>({})
  const draftsRef=useRef(textDrafts)
  const inputTasks=useRef(new Map<string,Promise<void>>())
  const [inputTaskStates,setInputTaskStates]=useState<Record<string,WorkflowInputTaskState>>({})
  function updateDrafts(next:Record<string,WorkflowTextDraft>){draftsRef.current=next;setTextDrafts(next)}
  function setTextDraft(definitionId:string,nodeId:string,baseText:string,text:string){
    const key=workflowDraftKey(definitionId,nodeId)
    setInputErrors(current=>{const next={...current};delete next[key];return next})
    const next={...draftsRef.current}
    if(text===baseText)delete next[key]
    else next[key]={definitionId,nodeId,baseText:next[key]?.baseText??baseText,text}
    updateDrafts(next)
  }
  function clearDrafts(applied:readonly WorkflowTextDraft[]){
    const next={...draftsRef.current}
    for(const draft of applied){
      const key=workflowDraftKey(draft.definitionId,draft.nodeId)
      if(next[key]===draft)delete next[key]
    }
    updateDrafts(next)
  }
  function trackInputTask(definitionId:string,nodeId:string,task:Promise<void>,retainFailure=false){
    const key=workflowDraftKey(definitionId,nodeId)
    inputTasks.current.set(key,task)
    setInputTaskStates(current=>({...current,[key]:'pending'}))
    // Keep rejected uploads blocking execution until a successful retry replaces them.
    const clear=()=>{
      if(inputTasks.current.get(key)!==task)return
      inputTasks.current.delete(key)
      setInputTaskStates(current=>{const next={...current};delete next[key];return next})
    }
    void task.then(clear,()=>{
      if(!retainFailure)clear()
      else if(inputTasks.current.get(key)===task)setInputTaskStates(current=>({...current,[key]:'failed'}))
    })
  }
  const reload=useCallback(async(poll=false)=>{
    if(!canEdit||poll&&activeRead.current&&!activeRead.current.signal.aborted)return
    activeRead.current?.abort()
    const controller=new AbortController()
    activeRead.current=controller
    try{
      const items=await listCanvasOutputs(projectId,canvasId,controller.signal)
      if(!controller.signal.aborted){setOutputs(items);setError('')}
    }catch(cause){
      if(!controller.signal.aborted)setError(cause instanceof Error?cause.message:'读取 Output 失败。')
    }finally{if(activeRead.current===controller)activeRead.current=null}
  },[projectId,canvasId,canEdit])
  const active=outputs.some(item=>canvasOutputIsActive(item.executionState))
  useEffect(()=>{
    draftsRef.current={};setTextDrafts({});setInputErrors({});inputTasks.current.clear();setInputTaskStates({})
  },[projectId,canvasId,authEpoch])
  useEffect(()=>{
    const leaving=(event:BeforeUnloadEvent)=>{
      if(!Object.keys(draftsRef.current).length&&!inputTasks.current.size)return
      event.preventDefault();event.returnValue=''
    }
    window.addEventListener('beforeunload',leaving)
    return ()=>window.removeEventListener('beforeunload',leaving)
  },[])
  useEffect(()=>{
    setOutputs([])
    if(!canEdit)return
    const controller=new AbortController()
    void apiClient.get<NodeCatalog>(`${project}/workflows/node-manifests`,controller.signal)
      .then(value=>{if(!controller.signal.aborted)setCatalog(value)}).catch(()=>{if(!controller.signal.aborted)setCatalog(null)})
    return ()=>controller.abort()
  },[project,canvasId,canEdit,authEpoch])
  useEffect(()=>{
    void reload()
    const focus=()=>void reload()
    const visibility=()=>{if(!document.hidden)void reload(true)}
    window.addEventListener('focus',focus)
    document.addEventListener('visibilitychange',visibility)
    return ()=>{window.removeEventListener('focus',focus);document.removeEventListener('visibilitychange',visibility);activeRead.current?.abort()}
  },[reload,bindingKey,canvasInputRevision,authEpoch])
  useEffect(()=>{
    if(!active)return
    const timer=window.setInterval(()=>void reload(true),1250)
    return ()=>window.clearInterval(timer)
  },[active,reload])

  async function current(definitionId:string,definitionRevision?:number){
    if(!port)throw Error('画布尚未就绪。')
    const pinned=definitionRevision??data.objects.map(readWorkflowBinding).find(binding=>binding?.workflowDefinitionId===definitionId)?.definitionRevision
    if(!pinned)throw Error('请先将此 Workflow 放到画布。')
    const value=await port.definition(definitionId,pinned)
    if(!value||value.nodes.some(node=>node.type==='output.canvas@1'))throw Error('请在独立 Workflow 中添加新版节点。')
    return value
  }
  function save(next:Pick<WorkflowDefinitionV2,'name'|'nodes'|'edges'|'workflowOutputs'>,expectedCanvasRevision:number,previous?:WorkflowDefinitionV2){
    const body={schemaVersion:2,...next,expectedCanvasRevision,...(previous&&{expectedRevision:previous.revision})}
    return previous
      ?apiClient.patch<WorkflowDefinitionV2>(`${authoring}/${encodeURIComponent(previous.id)}`,body)
      :apiClient.post<WorkflowDefinitionV2>(authoring,body)
  }
  async function author<T>(operation:(revision:number)=>Promise<T>){
    if(authoringLock.current)throw Error('其他 Workflow 修改正在保存，请稍后重试。')
    authoringLock.current=true
    setSaving(true)
    try{return await operation(await prepare())}
    finally{authoringLock.current=false;setSaving(false)}
  }
  async function prepareExecution(target?:CanvasOutput){
    if(!target)return prepare()
    if(preparingLock.current||authoringLock.current)throw Error('Workflow 修改正在保存，请稍后重试。')
    if(!port)throw Error('画布尚未就绪。')
    preparingLock.current=true
    setPreparing(true)
    const snapshot=Object.values(draftsRef.current)
    let sources:ReadonlySet<string>=new Set()
    try{
      // Uploads own their authoring transaction. Let them finish before acquiring ours.
      const initial=await port.definition(target.definitionId,target.definitionRevision)
      if(!initial)throw Error('无法读取当前 Output。')
      sources=workflowExecutionSources(initial,target.nodeId)
      await Promise.all([...inputTasks.current].filter(([key])=>{
        const [definitionId,nodeId]=JSON.parse(key) as [string,string]
        return definitionId===target.definitionId&&sources.has(nodeId)
      }).map(([,task])=>task))
      return await author(async()=>{
        const canvas=await port.canvas()
        const binding=canvas.objects.map(readWorkflowBinding).find(item=>item?.workflowDefinitionId===target.definitionId&&item.nodeId===target.nodeId)
        if(!binding)throw Error('Output 已从画布移除。')
        const graph=await port.definition(target.definitionId,binding.definitionRevision)
        if(!graph)throw Error('无法读取当前 Output。')
        const {nodes,applied}=applyWorkflowTextDrafts(graph,snapshot,workflowExecutionSources(graph,target.nodeId))
        const saved=nodes!==graph.nodes?await save({name:graph.name,nodes,edges:graph.edges,workflowOutputs:graph.workflowOutputs},canvas.document.revision,graph):graph
        clearDrafts(applied)
        setInputErrors(current=>{const next={...current};for(const draft of applied)delete next[workflowDraftKey(draft.definitionId,draft.nodeId)];return next})
        if(nodes!==graph.nodes){
          await refreshCanvas()
          await reload()
        }
        const latest=await port.canvas()
        const latestBinding=latest.objects.map(readWorkflowBinding).find(item=>item?.workflowDefinitionId===target.definitionId&&item.nodeId===target.nodeId)
        if(latestBinding?.definitionRevision!==saved.revision)throw Error('Workflow 已更新，请核对后重新生成。')
        return latest.document.revision
      })
    }catch(cause){
      const message=cause instanceof Error?cause.message:'无法保存输入，请重试。'
      setInputErrors(current=>({...current,...Object.fromEntries(snapshot.filter(draft=>draft.definitionId===target.definitionId&&sources.has(draft.nodeId))
        .map(draft=>[workflowDraftKey(draft.definitionId,draft.nodeId),message]))}))
      throw cause
    }finally{preparingLock.current=false;setPreparing(false)}
  }
  async function refresh(mutation?:{canvasRevision:number}){
    if(mutation&&mutation.canvasRevision!==revision)await refreshCanvas()
    await reload()
  }
  async function add(role:'input'|'output',type:CanvasOutputType,definitionId?:string){
    return author(async expectedCanvasRevision=>{
      const previous=definitionId?await current(definitionId):undefined
      const manifest=role==='input'?inputManifest(catalog,type):outputManifest(catalog,type)
      if(!manifest)throw Error('当前项目未启用所选类型。')
      const existingNodes=previous?.nodes??[]
      const node:Node={id:crypto.randomUUID(),name:nextWorkflowNodeName(existingNodes,role),
        type:manifest.typeId,nodeSchemaVersion:manifest.nodeSchemaVersion,registryVersion:manifest.registryVersion,
        inputs:manifest.inputs,outputs:manifest.outputs,parameters:role==='output'?{model:catalog!.models[type][0]}:
          type==='text'?{text:''}:{assetId:'',versionId:''}}
      try{
        const saved=await save({name:previous?.name??'未命名 Workflow',nodes:[...(previous?.nodes??[]),node],edges:previous?.edges??[],
          ...(previous?.workflowOutputs&&{workflowOutputs:previous.workflowOutputs})},expectedCanvasRevision,previous)
        return saved.id
      }finally{await refreshCanvas();await reload()}
    })
  }
  async function addConnectedOutput(request:CanvasOutputRequest,type:CanvasOutputType,prompt:string){
    if(!port)throw Error('画布尚未就绪。')
    return author(async()=>{
      const canvas=await port.canvas()
      const source=canvas.objects.find(object=>object.id===request.sourceId)
      const manifest=outputManifest(catalog,type)
      if(!source||!manifest)throw Error('来源或所选 Output 类型不可用。')
      const binding=readWorkflowBinding(source)
      const bound=binding?await port.definition(binding.workflowDefinitionId,binding.definitionRevision):null
      const boundSource=bound?.nodes.find(node=>node.id===binding?.nodeId)
      const canConnectSource=boundSource&&(boundSource.registryVersion.endsWith('-canvas-output-v1')||
        (['asset.text@1','asset.image@1'].includes(boundSource.type)&&!boundSource.inputs.length))
      const previous=canConnectSource&&bound&&!bound.nodes.some(node=>node.type==='output.canvas@1')?bound:undefined
      const sourceNode=previous?.nodes.find(node=>node.id===binding?.nodeId)
      const view=canvasObjectView(source)
      const dataType=sourceNode?.outputs[0]?.dataType??(view.material?'material.image@1':'text@1')
      const input=manifest.inputs.find(port=>port.dataType===dataType&&
        (dataType==='text@1'?port.id==='prompt':true))
      const outputPort=sourceNode?.outputs.find(port=>port.dataType===input?.dataType)
      if(!input||sourceNode&&!outputPort)throw Error('此来源无法连接所选 Output 类型。')
      const model=type==='text'&&dataType==='material.image@1'?catalog?.models.vision?.[0]:catalog?.models[type][0]
      if(!model)throw Error('当前项目未启用所需模型。')
      const nodes=[...(previous?.nodes??[])]
      const node:Node={id:crypto.randomUUID(),name:nextWorkflowNodeName(nodes,'output'),type:manifest.typeId,nodeSchemaVersion:manifest.nodeSchemaVersion,
        registryVersion:manifest.registryVersion,inputs:manifest.inputs,outputs:manifest.outputs,parameters:{model}}
      nodes.push(node)
      const edges=[...(previous?.edges??[])]
      if(sourceNode&&outputPort)edges.push({id:crypto.randomUUID(),relationType:'data',from:{nodeId:sourceNode.id,portId:outputPort.id},to:{nodeId:node.id,portId:input.id}})
      if(prompt.trim()){
        const textManifest=inputManifest(catalog,'text')
        if(!textManifest)throw Error('当前项目未启用文本 Input。')
        const instruction:Node={id:crypto.randomUUID(),name:nextWorkflowNodeName(nodes,'input'),type:textManifest.typeId,nodeSchemaVersion:textManifest.nodeSchemaVersion,
          registryVersion:textManifest.registryVersion,inputs:textManifest.inputs,outputs:textManifest.outputs,parameters:{text:prompt}}
        nodes.push(instruction)
        edges.push({id:crypto.randomUUID(),relationType:'data',from:{nodeId:instruction.id,portId:textManifest.outputs[0]!.id},to:{nodeId:node.id,portId:'prompt'}})
      }
      const saved=await save({name:previous?.name??'未命名 Workflow',nodes,edges,workflowOutputs:previous?.workflowOutputs},canvas.document.revision,previous)
      try{
        const latest=await port.canvas()
        const object=latest.objects.find(object=>{const ref=readWorkflowBinding(object);return ref?.workflowDefinitionId===saved.id&&ref.nodeId===node.id})
        if(!object)throw Error('Output 已创建，请重新读取画布。')
        const upsert=[{id:object.id,projectId,documentId:canvasId,...canvasObjectInput({...canvasObjectView(object),x:request.x,y:request.y})}]
        if(!sourceNode){
          const latestSource=latest.objects.find(object=>object.id===source.id)
          if(!latestSource)throw Error('来源已移除，Output 已保留。请重新连接。')
          const sourceView=canvasObjectView(latestSource)
          upsert.push({id:source.id,projectId,documentId:canvasId,...canvasObjectInput({...sourceView,references:[...(sourceView.references??[]),
            {objectId:object.id,workflowInput:{definitionId:saved.id,nodeId:node.id,portId:input.id}}]})})
        }
        await apiClient.patch(`${project}/canvases/${encodeURIComponent(canvasId)}`,{expectedRevision:latest.document.revision,upsert,deleteIds:[]})
        return object.id
      }finally{await refreshCanvas();await reload()}
    })
  }
  async function register(definitionId:string,definitionRevision:number,nodeId:string,type:CanvasOutputType){
    await author(async expectedCanvasRevision=>{
      await createCanvasOutput(projectId,canvasId,{definitionId,definitionRevision,nodeId,generationType:type,expectedCanvasRevision})
      await refreshCanvas()
      await reload()
    })
  }
  async function changeInput(definitionId:string,definitionRevision:number,nodeId:string,change:CanvasInputChange){
    await author(async expectedCanvasRevision=>{
      const graph=await current(definitionId,definitionRevision)
      const node=graph.nodes.find(item=>item.id===nodeId)
      if(!node)throw Error('输入节点已移除。')
      let edited:Node
      if('type' in change){
        const manifest=inputManifest(catalog,change.type)
        if(!manifest)throw Error('当前项目未启用所选类型。')
        const activeText=change.pendingText===undefined?node:{...node,parameters:{text:change.pendingText}}
        edited=switchInputSource(activeText,manifest)
      }else if('text' in change){
        if(node.type!=='asset.text@1')throw Error('输入类型已更新，请重新打开。')
        edited={...node,parameters:{text:change.text}}
      }else{
        if(node.type!=='asset.image@1')throw Error('输入类型已更新，请重新打开。')
        const manifest=inputManifest(catalog,'image')
        if(!manifest)throw Error('当前项目未启用图片输入。')
        const {inputSettings:settings,...details}=node
        const text=settings?.text
        edited={...details,registryVersion:manifest.registryVersion,nodeSchemaVersion:manifest.nodeSchemaVersion,
          inputs:manifest.inputs,outputs:manifest.outputs,parameters:{...change.image},
          ...(text&&{inputSettings:{text}})}
      }
      await save({name:graph.name,nodes:graph.nodes.map(item=>item.id===nodeId?edited:item),edges:switchInputOutput(graph.edges,node,edited,graph.nodes),
        ...(graph.workflowOutputs&&{workflowOutputs:graph.workflowOutputs.map(output=>{
          const port=edited.outputs[0]
          return output.nodeId===node.id&&port?{...output,portId:port.id}:output
        })})},expectedCanvasRevision,graph)
      const draft=draftsRef.current[workflowDraftKey(definitionId,nodeId)]
      if(draft&&('type' in change||'text' in change&&change.text===draft.text))clearDrafts([draft])
      await refreshCanvas()
      await reload()
    })
  }
  async function changeOutput(definitionId:string,definitionRevision:number,nodeId:string,parameters:Record<string,string|number|boolean>){
    await author(async expectedCanvasRevision=>{
      const graph=await current(definitionId,definitionRevision)
      const node=graph.nodes.find(item=>item.id===nodeId)
      if(!node||!node.registryVersion.endsWith('-canvas-output-v1'))throw Error('请选择当前画布中的 Output。')
      const manifest='size' in parameters?imageResolutionManifest(node,catalog?.manifests??[]):undefined
      if('size' in parameters&&!manifest)throw Error('当前 Output 不支持修改分辨率。')
      const edited={...node,...(manifest&&{registryVersion:manifest.registryVersion,inputs:manifest.inputs,outputs:manifest.outputs}),parameters}
      await save({name:graph.name,nodes:graph.nodes.map(item=>item.id===nodeId?edited:item),edges:graph.edges,workflowOutputs:graph.workflowOutputs},expectedCanvasRevision,graph)
      await refreshCanvas()
      await reload()
    })
  }
  return {outputs,error,reload,refresh,add,addConnectedOutput,register,changeInput,changeOutput,textDrafts,inputErrors,inputTaskStates,setTextDraft,trackInputTask,catalog,saving:saving||preparing,prepareExecution,available:Boolean(catalog),
    inputTypes:(['text','image'] as const).filter(type=>inputManifest(catalog,type)),
    outputTypes:(['text','image'] as const).filter(type=>outputManifest(catalog,type))}
}

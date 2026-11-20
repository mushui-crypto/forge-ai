import {useCallback,useEffect,useRef,useState} from 'react'
import {apiClient} from '@/api/client'
import {readWorkflowBinding} from '@/infrastructure/repository/workflow-binding'
import type {WorkflowDefinitionV2,WorkflowImageInput} from '@/infrastructure/repository/domain'
import type {NodeManifest} from '@/infrastructure/repository/workflow-node-registry'
import type {ConnectionCanvas,ConnectionPort} from '@/services/workflow/canvas-connections'
import {canvasOutputIsActive,createCanvasOutput,listCanvasOutputs,type CanvasOutput,type CanvasOutputType} from '@/services/workflow/canvas-output'
import {switchInputOutput,switchInputSource} from './workflow-input-draft'

type Node=WorkflowDefinitionV2['nodes'][number]
type NodeCatalog={manifests:NodeManifest[];models:Record<CanvasOutputType,string[]>}
export type CanvasInputChange={type:CanvasOutputType;pendingText?:string}|{text:string}|{image:WorkflowImageInput}

function inputManifest(catalog:NodeCatalog|null,type:CanvasOutputType){
  const id=type==='text'?'asset.text@1':'asset.image@1'
  return catalog?.manifests.filter(item=>item.typeId===id&&item.executable&&item.availability==='available'&&item.inputs.length===0&&
    (type==='text'?item.configSchema.properties.text:item.configSchema.properties.assetId&&item.configSchema.properties.versionId))
    .sort((a,b)=>b.nodeSchemaVersion-a.nodeSchemaVersion)[0]
}

function outputManifest(catalog:NodeCatalog|null,type:CanvasOutputType){
  if(!catalog?.models[type]?.length)return undefined
  const id=type==='text'?'ai.text.generate@1':'ai.image.generate@1'
  const suffix='-canvas-output-v1'
  const managed=catalog.manifests.filter(item=>item.typeId===id&&item.executable&&item.availability==='available'&&
    item.registryVersion.endsWith(suffix))
  return managed.find(item=>item.nodeSchemaVersion===2)??managed[0]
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
    window.addEventListener('focus',focus)
    return ()=>{window.removeEventListener('focus',focus);activeRead.current?.abort()}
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
    try{return await operation(await prepare())}
    finally{authoringLock.current=false}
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
      const node:Node={id:crypto.randomUUID(),name:role==='input'?'Input':'Output',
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
      await save({name:graph.name,nodes:graph.nodes.map(item=>item.id===nodeId?edited:item),edges:switchInputOutput(graph.edges,node,edited),
        ...(graph.workflowOutputs&&{workflowOutputs:graph.workflowOutputs.map(output=>{
          const port=edited.outputs[0]
          return output.nodeId===node.id&&port?{...output,portId:port.id}:output
        })})},expectedCanvasRevision,graph)
      await refreshCanvas()
      await reload()
    })
  }
  return {outputs,error,reload,refresh,add,register,changeInput,available:Boolean(catalog),
    inputTypes:(['text','image'] as const).filter(type=>inputManifest(catalog,type)),
    outputTypes:(['text','image'] as const).filter(type=>outputManifest(catalog,type))}
}

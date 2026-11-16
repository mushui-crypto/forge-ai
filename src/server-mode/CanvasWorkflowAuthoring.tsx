import {useEffect,useRef,useState} from 'react'
import {apiClient} from '@/api/client'
import {Button} from '@/components/ui/button'
import {Select} from '@/components/ui/select'
import {readWorkflowBinding} from '@/infrastructure/repository/workflow-binding'
import type {PersistedWorkflowDefinition,WorkflowDefinitionV2} from '@/infrastructure/repository/domain'
import type {NodeManifest} from '@/infrastructure/repository/workflow-node-registry'
import type {ConnectionCanvas} from '@/services/workflow/canvas-connections'

const types=['asset.text@1','asset.image@1','ai.image.generate@1','output.canvas@1'] as const
const links=[
  {label:'Text Input → AI Generate',from:0,to:2,out:'text',input:'prompt'},
  {label:'Image Input → AI Generate',from:1,to:2,out:'image',input:'reference'},
  {label:'AI Generate → Canvas Output',from:2,to:3,out:'image',input:'image'},
]
type Reference={nodeId:string;objectId:string;connected:boolean}
type Generator={nodeId:string;referenceId:string}
type OutputDraft={nodeId:string;generatorId:string;strategy:string;targetId:string;connected:boolean}
type Draft={name:string;prompt:string;textId:string;references:Reference[];generators:Generator[];outputs:OutputDraft[];ids:string[];enabled:boolean[];definitionId?:string;revision?:number}

function referenceOptions(canvas:ConnectionCanvas){
  const options=canvas.objects.filter(object=>object.kind==='image'&&object.content&&typeof object.content==='object'&&!Array.isArray(object.content)&&object.content.material)
  const textOptions=canvas.objects.filter(object=>object.kind==='text'&&object.content&&typeof object.content==='object'&&
    !Array.isArray(object.content)&&!object.content.container&&typeof object.content.text==='string'&&object.content.text.trim()&&!readWorkflowBinding(object))
  return {options,textOptions}
}

function draftFromVersion(definition:WorkflowDefinitionV2,canvas:ConnectionCanvas,revision:number):Draft {
  const id=definition.id
  const {options,textOptions}=referenceOptions(canvas)
  const ids=types.map(type=>definition.nodes.find(node=>node.type===type)?.id??'')
  const text=definition.nodes.find(node=>node.id===ids[0])?.parameters as {text?:string}|undefined
  const outputs=definition.nodes.filter(node=>node.type==='output.canvas@1').map(node=>{
    const config=node.parameters as {strategy?:string;targetId?:string}|null
    const edge=definition.edges.find(edge=>edge.relationType==='data'&&edge.from.portId==='image'&&
      edge.to.nodeId===node.id&&edge.to.portId==='image')
    return {nodeId:node.id,generatorId:edge?.from.nodeId??ids[2],strategy:config?.strategy??'auto',targetId:config?.targetId??'',
      connected:Boolean(edge)}
  })
  const imageObject=(nodeId:string)=>options.find(object=>object.references.some(ref=>
    ref.workflowInput?.definitionId===id&&ref.workflowInput.nodeId===nodeId))?.id??''
  const imageNodes=definition.nodes.filter(node=>node.type==='asset.image@1')
  const imageEdges=definition.edges.filter(edge=>edge.relationType==='data'&&edge.to.nodeId===ids[2]&&edge.to.portId==='reference')
  const orderedIds=[...new Set([...imageEdges.map(edge=>edge.from.nodeId),...imageNodes.map(node=>node.id)])]
  const references=orderedIds.filter(nodeId=>imageNodes.some(node=>node.id===nodeId)).map(nodeId=>({
    nodeId,objectId:imageObject(nodeId),
    connected:imageEdges.some(edge=>edge.from.nodeId===nodeId),
  }))
  const textSource=textOptions.find(object=>object.references.some(ref=>ref.workflowInput?.definitionId===id&&ref.workflowInput.nodeId===ids[0]))
  const generators=definition.nodes.filter(node=>node.type==='ai.image.generate@1'&&node.id!==ids[2]).map(node=>({
    nodeId:node.id,
    referenceId:definition.edges.find(edge=>edge.relationType==='data'&&edge.to.nodeId===node.id&&edge.to.portId==='reference')?.from.nodeId??'',
  }))
  return {name:definition.name,prompt:text?.text??'',textId:text?.text?.trim()?'':textSource?.id??'',references,generators,outputs,
    ids,enabled:links.map(link=>definition.edges.some(edge=>edge.relationType==='data'&&edge.from.nodeId===ids[link.from]&&edge.to.nodeId===ids[link.to]&&edge.from.portId===link.out&&edge.to.portId===link.input)),definitionId:id,revision}
}

export function CanvasWorkflowAuthoring({canvas,definitions,ready,onSaved}:{
  canvas:ConnectionCanvas;definitions:readonly PersistedWorkflowDefinition[];ready:boolean;onSaved:(canvas:ConnectionCanvas)=>Promise<void>
}){
  const path=`/api/v1/projects/${encodeURIComponent(canvas.document.projectId)}/canvases/${encodeURIComponent(canvas.document.id)}` as const
  const [capability,setCapability]=useState<{enabled:boolean;model:string;manifests:NodeManifest[];maxReferenceImages?:number;maxCanvasOutputs?:number;maxGenerators?:number}|null>(null)
  const [draft,setDraft]=useState<Draft|null>(null)
  const priorNodes=useRef<WorkflowDefinitionV2['nodes']>([])
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const pending=useRef<{key:string;body:Record<string,unknown>}|null>(null)
  useEffect(()=>{
    const abort=new AbortController()
    let retry:ReturnType<typeof setTimeout>|undefined
    const load=(attempt:number)=>void apiClient.get<NonNullable<typeof capability>>(`${path}/workflow-authoring`,abort.signal)
      .then(setCapability).catch(()=>{if(!abort.signal.aborted&&attempt<2)retry=setTimeout(()=>load(attempt+1),500)})
    load(0)
    return ()=>{abort.abort();clearTimeout(retry)}
  },[path])
  if(!capability?.enabled)return null
  const canvasDefinitions=new Map(definitions.filter(definition=>definition.nodes.some(node=>node.type==='output.canvas@1'))
    .map(definition=>[definition.id,definition.name]))
  const existing=[...new Map(canvas.objects.flatMap(object=>{
    const binding=readWorkflowBinding(object)
    return binding&&canvasDefinitions.has(binding.workflowDefinitionId)?[[binding.workflowDefinitionId,binding] as const]:[]
  })).values()]
  const maxReferences=capability.maxReferenceImages??1
  const {options,textOptions}=referenceOptions(canvas)
  const eligibleOptions=options
  const missingImage=(ref:Reference)=>!eligibleOptions.some(option=>option.id===ref.objectId)
  const missingText=Boolean(draft&&(draft.textId?!textOptions.some(option=>option.id===draft.textId):!draft.prompt.trim()))
  const update=(fields:Partial<Draft>)=>setDraft(current=>current?{...current,...fields}:current)
  const start=()=>{
    setMessage('')
    const ids=types.map(()=>crypto.randomUUID())
    const next:Draft={name:'',prompt:'',textId:'',references:[{nodeId:crypto.randomUUID(),objectId:'',connected:false}],generators:[],outputs:[{nodeId:crypto.randomUUID(),generatorId:ids[2],strategy:'auto',targetId:'',connected:false}],ids,enabled:links.map(()=>false)}
    priorNodes.current=[]
    setDraft(next)
  }
  const edit=async(id:string)=>{
    const binding=existing.find(binding=>binding.workflowDefinitionId===id)
    if(!binding)return
    setBusy(true);setMessage('')
    try{
      const definition=await apiClient.get<WorkflowDefinitionV2>(`/api/v1/projects/${encodeURIComponent(canvas.document.projectId)}/workflows/definitions/${encodeURIComponent(id)}?revision=${binding.definitionRevision}`)
      const next=draftFromVersion(definition,canvas,definition.revision)
      priorNodes.current=definition.nodes
      setDraft(next)
    }catch(error){setMessage(error instanceof Error?error.message:'无法打开 Workflow。')}
    finally{setBusy(false)}
  }
  const upload=async(file:File)=>{
    if(busy||!ready)return
    if(!['image/png','image/jpeg'].includes(file.type)){
      setMessage('请选择 PNG 或 JPEG 图片。')
      return
    }
    setBusy(true);setMessage('')
    try{
      const storage=`/api/v1/projects/${encodeURIComponent(canvas.document.projectId)}/storage/uploads` as const
      const {uploadId,uploadUrl,headers}=await apiClient.post<{uploadId:string;uploadUrl:string;headers:Record<string,string>}>(storage,{
        fileName:file.name,mediaType:file.type,sizeBytes:file.size,
      })
      const uploaded=await fetch(uploadUrl,{method:'PUT',headers,body:file})
      if(!uploaded.ok)throw Error('图片上传失败。')
      const {material}=await apiClient.post<{material:{materialId:string;uri:string;mediaType:string}}>(`${storage}/${encodeURIComponent(uploadId)}/complete`,{})
      const id=crypto.randomUUID()
      const updated=await apiClient.patch<ConnectionCanvas>(path,{expectedRevision:canvas.document.revision,deleteIds:[],upsert:[{
        id,kind:'image',projectId:canvas.document.projectId,documentId:canvas.document.id,
        position:{x:28,y:28},size:{width:150,height:150},references:[],source:{kind:'manual'},revision:1,
        content:{name:file.name,material:{id:material.materialId,uri:material.uri,mediaType:material.mediaType,mock:false}},
      }]})
      await onSaved(updated)
      setDraft(current=>current?{...current,references:current.references.map((ref,index)=>index===0?{...ref,objectId:id}:ref)}:current)
    }catch(error){setMessage(error instanceof Error?error.message:'图片上传失败。')}
    finally{setBusy(false)}
  }
  const save=async()=>{
    if(!draft||busy||missingText||draft.references.some(missingImage))return
    setBusy(true);setMessage('')
    try{
      if(!pending.current){
        const multi=draft.references.length>1
        const node=(type:typeof types[number],id:string,parameters:Record<string,unknown>,ordered=false)=>{
          const version=type==='output.canvas@1'?1:type==='ai.image.generate@1'&&ordered?3:2
          const manifest=capability.manifests.find(item=>item.typeId===type&&item.nodeSchemaVersion===version)
          if(!manifest)throw Error('节点能力不可用。')
          return {id,type,nodeSchemaVersion:version,registryVersion:manifest.registryVersion,parameters}
        }
        const modelParameters=(nodeId:string)=>{
          const config=priorNodes.current.find(node=>node.id===nodeId)?.parameters
          return config&&typeof config==='object'&&!Array.isArray(config)?{model:capability.model,...config}:{model:capability.model}
        }
        const nodes=[node('asset.text@1',draft.ids[0],draft.textId?{}:{text:draft.prompt}),
          ...draft.references.map(ref=>node('asset.image@1',ref.nodeId,{})),
          node('ai.image.generate@1',draft.ids[2],modelParameters(draft.ids[2]),multi),
          ...draft.generators.map(generator=>node('ai.image.generate@1',generator.nodeId,modelParameters(generator.nodeId))),
          ...draft.outputs.map(output=>node('output.canvas@1',output.nodeId,{
            canvasId:canvas.document.id,strategy:output.strategy,
            ...(output.strategy==='target'?{targetId:output.targetId,targetRevision:options.find(option=>option.id===output.targetId)?.revision}:{})
          }))]
        const edges=links.flatMap((link,index)=>index===0&&draft.enabled[index]?[{id:`data-${index}`,relationType:'data',
          from:{nodeId:draft.ids[link.from],portId:link.out},to:{nodeId:draft.ids[link.to],portId:link.input}}]:[])
        for(const ref of draft.references.filter(ref=>ref.connected)){
          edges.push({id:multi?`reference-${ref.nodeId}`:'data-1',relationType:'data',from:{nodeId:ref.nodeId,portId:'image'},to:{nodeId:draft.ids[2],portId:'reference'}})
        }
        for(const generator of draft.generators){
          edges.push({id:`prompt-${generator.nodeId}`,relationType:'data',from:{nodeId:draft.ids[0],portId:'text'},to:{nodeId:generator.nodeId,portId:'prompt'}})
          if(generator.referenceId)edges.push({id:`ref-${generator.nodeId}`,relationType:'data',from:{nodeId:generator.referenceId,portId:'image'},to:{nodeId:generator.nodeId,portId:'reference'}})
        }
        for(const output of draft.outputs.filter(item=>item.connected)){
          edges.push({id:draft.outputs.length===1?'data-2':`output-${output.nodeId}`,relationType:'data',
            from:{nodeId:output.generatorId,portId:'image'},to:{nodeId:output.nodeId,portId:'image'}})
        }
        pending.current={key:crypto.randomUUID(),body:{name:draft.name,nodes,edges,
          ...(multi?{imageSources:draft.references.map(({nodeId,objectId})=>({nodeId,objectId}))}:{imageObjectId:draft.references[0]?.objectId}),
          ...(draft.textId?{textObjectId:draft.textId}:{}),
          expectedCanvasRevision:canvas.document.revision,...(draft.definitionId?{definitionId:draft.definitionId,expectedRevision:draft.revision}:{})}}
      }
      const {key,body}=pending.current
      const result=await apiClient.post<{canvas:ConnectionCanvas;definition:WorkflowDefinitionV2}>(`${path}/workflow-authoring`,body,key)
      await onSaved(result.canvas)
      pending.current=null
      setDraft(null);setMessage(`已保存 v${result.definition.revision}`)
    }catch(error){
      if(error&&typeof error==='object'&&'status'in error&&typeof error.status==='number'&&error.status>=400&&error.status<500)pending.current=null
      setMessage(error instanceof Error?error.message:'保存结果未知，请重试保存。')
    }finally{setBusy(false)}
  }
  const updateReference=(nodeId:string,change:Partial<Reference>)=>{
    if(draft)update({references:draft.references.map(ref=>ref.nodeId===nodeId?{...ref,...change}:ref)})
  }
  const moveReference=(index:number,delta:number)=>{
    if(!draft)return
    const next=index+delta
    if(next<0||next>=draft.references.length)return
    const references=[...draft.references]
    const [reference]=references.splice(index,1)
    references.splice(next,0,reference!)
    update({references})
  }
  const updateOutput=(nodeId:string,change:Partial<OutputDraft>)=>{
    if(draft)update({outputs:draft.outputs.map(output=>output.nodeId===nodeId?{...output,...change}:output)})
  }
  const disabled=busy||Boolean(pending.current)
  return <section className="canvas-side-section canvas-workflow-binding" aria-label="编辑 Workflow">
    {!draft&&<Button type="button" disabled={busy||!ready} onClick={start}>新建图像 Workflow</Button>}
    {!draft&&existing.map(binding=><Button key={binding.workflowDefinitionId} type="button" disabled={busy||!ready} onClick={()=>void edit(binding.workflowDefinitionId)}>编辑 {canvasDefinitions.get(binding.workflowDefinitionId)}</Button>)}
    {draft&&<>
      <label className="canvas-field">Workflow 名称<input value={draft.name} disabled={disabled} onChange={event=>update({name:event.target.value})}/></label>
      {textOptions.length>0&&<label className="canvas-field">文本来源<Select label="文本来源" value={draft.textId||'manual'} disabled={disabled}
        onValueChange={value=>update({textId:value==='manual'?'':value})}
        options={[{value:'manual',label:'手动输入'},...textOptions.map(object=>({value:object.id,label:String((object.content as {name?:string}).name??object.id)}))]}/></label>}
      {!draft.textId&&<label className="canvas-field">Text Input<textarea value={draft.prompt} disabled={disabled} onChange={event=>update({prompt:event.target.value})}/></label>}
      {draft.references.map((ref,index)=><div className="canvas-field" key={ref.nodeId}>
        <label>{draft.references.length>1?`参考图 ${index+1}`:'Image Input'}
          <Select label={index===0?'选择参考图':`选择参考图 ${index+1}`} value={ref.objectId} placeholder="选择项目图片" disabled={disabled}
            onValueChange={objectId=>updateReference(ref.nodeId,{objectId})}
            options={eligibleOptions.filter(object=>!draft.references.some(other=>other.nodeId!==ref.nodeId&&other.objectId===object.id))
              .map(object=>({value:object.id,label:String((object.content as {name?:string}).name??object.id)}))}/>
        </label>
        {draft.references.length>1&&<div className="execution-actions">
          <Button type="button" aria-label={`上移参考图 ${index+1}`} disabled={disabled||index===0} onClick={()=>moveReference(index,-1)}>上移</Button>
          <Button type="button" aria-label={`下移参考图 ${index+1}`} disabled={disabled||index===draft.references.length-1} onClick={()=>moveReference(index,1)}>下移</Button>
          <Button type="button" aria-label={`移除参考图 ${index+1}`} disabled={disabled}
            onClick={()=>update({references:draft.references.filter(other=>other.nodeId!==ref.nodeId)})}>移除</Button>
        </div>}
      </div>)}
      {maxReferences>1&&<Button type="button" disabled={disabled||draft.references.length>=maxReferences}
        onClick={()=>update({references:[...draft.references,{nodeId:crypto.randomUUID(),objectId:'',connected:true}]})}>添加参考图</Button>}
      {<label className="canvas-field">上传参考图<input aria-label="上传参考图" type="file" accept="image/png,image/jpeg" disabled={disabled||!ready}
        onChange={event=>{const file=event.currentTarget.files?.[0];event.currentTarget.value='';if(file)void upload(file)}}/></label>}
      <p>AI Generate · {(priorNodes.current.find(node=>node.id===draft.ids[2])?.parameters as {model?:string}|null)?.model??capability.model}</p>
      {draft.generators.map((generator,index)=><div className="canvas-field" key={generator.nodeId}>
        <label>AI Generate {index+2} · 参考来源
          <Select label={`AI Generate ${index+2} 参考来源`} value={generator.referenceId} disabled={disabled}
            onValueChange={referenceId=>update({generators:draft.generators.map(item=>item.nodeId===generator.nodeId?{...item,referenceId}:item)})}
            options={[...draft.references.map((item,i)=>({value:item.nodeId,label:`参考图 ${i+1}`})),
              ...[draft.ids[2],...draft.generators.slice(0,index).map(item=>item.nodeId)].map((id,i)=>({value:id,label:`AI Generate ${i+1} 的结果`}))]}/>
        </label>
        <Button type="button" disabled={disabled} onClick={()=>update({
          generators:draft.generators.filter(item=>item.nodeId!==generator.nodeId)
            .map(item=>item.referenceId===generator.nodeId?{...item,referenceId:draft.references[0]?.nodeId??''}:item),
          outputs:draft.outputs.map(item=>item.generatorId===generator.nodeId?{...item,generatorId:draft.ids[2]}:item),
        })}>移除 AI Generate {index+2}</Button>
      </div>)}
      {((capability.maxGenerators??1)>1||draft.generators.length>0)&&<Button type="button" disabled={disabled||draft.generators.length+1>=(capability.maxGenerators??1)}
        onClick={()=>update({generators:[...draft.generators,{nodeId:crypto.randomUUID(),referenceId:draft.references[0]?.nodeId??''}]})}>添加 AI Generate</Button>}
      {draft.outputs.map((output,index)=><div key={output.nodeId} className="canvas-field">
        <label>{draft.outputs.length===1?'Canvas Output':`Canvas Output ${index+1}`}
          <Select label={index===0?'写回方式':`写回方式 ${index+1}`} value={output.strategy} disabled={disabled}
            onValueChange={strategy=>updateOutput(output.nodeId,{strategy})}
            options={[{value:'auto',label:'自动创建'},{value:'target',label:'绑定已有对象'},{value:'history',label:'仅保留运行历史'}]}/>
        </label>
        {draft.generators.length>0&&<label>生成来源
          <Select label={`Output ${index+1} 生成来源`} value={output.generatorId} disabled={disabled}
            onValueChange={generatorId=>updateOutput(output.nodeId,{generatorId})}
            options={[draft.ids[2],...draft.generators.map(generator=>generator.nodeId)].map((id,i)=>({value:id,label:`AI Generate ${i+1}`}))}/>
        </label>}
        {output.strategy==='target'&&<label>输出目标
          <Select label={index===0?'选择输出目标':`选择输出目标 ${index+1}`} value={output.targetId} disabled={disabled}
            onValueChange={targetId=>updateOutput(output.nodeId,{targetId})}
            options={options.filter(object=>!draft.references.some(ref=>ref.objectId===object.id)&&
              !draft.outputs.some(item=>item.nodeId!==output.nodeId&&item.strategy==='target'&&item.targetId===object.id))
              .map(object=>({value:object.id,label:String((object.content as {name?:string}).name??object.id)}))}/>
        </label>}
        {draft.outputs.length>1&&<Button type="button" variant="ghost" aria-label={`移除 Output ${index+1}`} disabled={disabled}
          onClick={()=>update({outputs:draft.outputs.filter(item=>item.nodeId!==output.nodeId)})}>移除 Output</Button>}
      </div>)}
      <Button type="button" disabled={disabled||draft.outputs.length>=(capability.maxCanvasOutputs??1)}
        onClick={()=>update({outputs:[...draft.outputs,{nodeId:crypto.randomUUID(),generatorId:draft.ids[2],strategy:'auto',targetId:'',connected:true}]})}>添加 Output</Button>
      <fieldset disabled={disabled}><legend>连接端口</legend>{links.map((link,index)=>index===1?
        draft.references.map((ref,i)=><label key={ref.nodeId} className="canvas-field">
          <input type="checkbox" checked={ref.connected} onChange={event=>updateReference(ref.nodeId,{connected:event.target.checked})}/>
          {draft.references.length>1?`参考图 ${i+1} → AI Generate`:link.label}
        </label>):index===2?draft.outputs.map((output,i)=><label key={output.nodeId} className="canvas-field">
          <input type="checkbox" checked={output.connected} onChange={event=>updateOutput(output.nodeId,{connected:event.target.checked})}/>
          {draft.outputs.length===1?link.label:`AI Generate → Canvas Output ${i+1}`}
        </label>):<label key={link.label} className="canvas-field">
          <input type="checkbox" checked={draft.enabled[index]} onChange={event=>update({enabled:draft.enabled.map((value,i)=>i===index?event.target.checked:value)})}/>
          {link.label}
        </label>)}</fieldset>
      <Button type="button" disabled={busy||!ready||!draft.name.trim()||missingText||draft.references.some(missingImage)||draft.generators.some(generator=>!draft.references.some(ref=>ref.nodeId===generator.referenceId)&&generator.referenceId!==draft.ids[2]&&!draft.generators.some(item=>item.nodeId===generator.referenceId))||draft.outputs.some(output=>output.strategy==='target'&&!output.targetId)} onClick={()=>void save()}>{pending.current?'重试保存':draft.definitionId?'保存新版本':'保存 Workflow'}</Button>
      <Button type="button" disabled={disabled} onClick={()=>setDraft(null)}>取消编辑</Button>
    </>}
    {message&&<p role="status">{message}</p>}
  </section>
}

import {canvasMainPromptLink,saveCanvasMainPromptLink} from './canvas-workflow-prompt-links'
import {Dialog} from 'radix-ui'
import {PenLine} from 'lucide-react'
import {useEffect,useRef,useState} from 'react'
import {apiClient} from '@/api/client'
import {Button} from '@/components/ui/button'
import {WorkflowOutputNode,workflowOutputKind} from './WorkflowOutputNode'
import {WorkflowPortOutputSettings} from './WorkflowPortOutputSettings'
import {Select} from '@/components/ui/select'
import {readWorkflowBinding} from '@/infrastructure/repository/workflow-binding'
import type {PersistedWorkflowDefinition,WorkflowDefinitionV2,WorkflowOutputDeclaration} from '@/infrastructure/repository/domain'
import type {NodeManifest} from '@/infrastructure/repository/workflow-node-registry'
import type {ConnectionCanvas} from '@/services/workflow/canvas-connections'
import './workflow-management.css'

const types=['asset.text@1','asset.image@1','ai.image.generate@1','output.canvas@1'] as const
const links=[
  {label:'Text Input → AI Generate',from:0,to:2,out:'text',input:'prompt'},
  {label:'Image Input → AI Generate',from:1,to:2,out:'image',input:'reference'},
]
type Reference={nodeId:string;objectId:string;connected:boolean}
type Generator={nodeId:string;referenceId:string;useMainPrompt:boolean;mainPromptLink?:WorkflowDefinitionV2['edges'][number]}
type OutputDraft={nodeId:string;name?:string;generatorId:string;strategy:string;targetId:string;connected:boolean}
type Draft={name:string;prompt:string;textId:string;extraPrompts?:{id:string;text:string;targets:string[]}[];references:Reference[];generators:Generator[];outputs:OutputDraft[];workflowOutputs?:readonly WorkflowOutputDeclaration[];ids:string[];enabled:boolean[];definitionId:string;revision:number}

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
    return {nodeId:node.id,name:node.name,generatorId:edge?.from.nodeId??ids[2],strategy:config?.strategy??'auto',targetId:config?.targetId??'',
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
  const generators=definition.nodes.filter(node=>node.type==='ai.image.generate@1'&&node.id!==ids[2]).map(node=>{
    const mainPromptLink=canvasMainPromptLink(definition.edges,ids[0],node.id)
    return {nodeId:node.id,mainPromptLink,useMainPrompt:Boolean(mainPromptLink),
      referenceId:definition.edges.find(edge=>edge.relationType==='data'&&edge.to.nodeId===node.id&&edge.to.portId==='reference')?.from.nodeId??''}
  })
  const extraPrompts=definition.nodes.filter(node=>node.type==='asset.text@1'&&node.id!==ids[0]).map(node=>({
    id:node.id,text:(node.parameters as {text?:string}|null)?.text??'',
    targets:definition.edges.filter(edge=>edge.relationType==='data'&&edge.from.nodeId===node.id&&edge.to.portId==='prompt').map(edge=>edge.to.nodeId),
  }))
  return {name:definition.name,prompt:text?.text??'',textId:text?.text?.trim()?'':textSource?.id??'',extraPrompts,references,generators,outputs,workflowOutputs:definition.workflowOutputs,
    ids,enabled:links.map(link=>definition.edges.some(edge=>edge.relationType==='data'&&edge.from.nodeId===ids[link.from]&&edge.to.nodeId===ids[link.to]&&edge.from.portId===link.out&&edge.to.portId===link.input)),definitionId:id,revision}
}

export function CanvasWorkflowAuthoring({canvas,definitions,ready,onSaved,selectedId,compact=false}:{
  compact?:boolean;selectedId?:string;canvas:ConnectionCanvas;definitions:readonly PersistedWorkflowDefinition[];ready:boolean;onSaved:(canvas:ConnectionCanvas)=>Promise<void>
}){
  const path=`/api/v1/projects/${encodeURIComponent(canvas.document.projectId)}/canvases/${encodeURIComponent(canvas.document.id)}` as const
  const [capability,setCapability]=useState<{enabled:boolean;model:string;manifests:NodeManifest[];maxReferenceImages?:number;maxGenerators?:number}|null>(null)
  const editorTrigger=useRef<HTMLButtonElement>(null)
  const [draft,setDraft]=useState<Draft|null>(null)
  const savedDraft=useRef<Draft|null>(null)
  const priorNodes=useRef<WorkflowDefinitionV2['nodes']>([])
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const pending=useRef<{key:string;body:Record<string,unknown>;metadataOnly?:boolean}|null>(null)
  useEffect(()=>{
    const abort=new AbortController()
    let retry:ReturnType<typeof setTimeout>|undefined
    const load=(attempt:number)=>void apiClient.get<NonNullable<typeof capability>>(`${path}/workflow-authoring`,abort.signal)
      .then(setCapability).catch(()=>{if(!abort.signal.aborted&&attempt<2)retry=setTimeout(()=>load(attempt+1),500)})
    load(0)
    return ()=>{abort.abort();clearTimeout(retry)}
  },[path])
  if(!capability?.enabled)return compact?<Button variant="ghost" size="icon-sm" aria-label="编辑 Workflow" disabled><PenLine size={16}/></Button>:null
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
  const missingText=Boolean(draft&&((draft.textId?!textOptions.some(option=>option.id===draft.textId):!draft.prompt.trim())||
    draft.extraPrompts?.some(item=>!item.text.trim())))
  const update=(fields:Partial<Draft>)=>setDraft(current=>current?{...current,...fields}:current)
  const edit=async(id:string)=>{
    const binding=existing.find(binding=>binding.workflowDefinitionId===id)
    if(!binding)return
    setBusy(true);setMessage('')
    try{
      const definition=await apiClient.get<WorkflowDefinitionV2>(`/api/v1/projects/${encodeURIComponent(canvas.document.projectId)}/workflows/definitions/${encodeURIComponent(id)}?revision=${binding.definitionRevision}`)
      const next=draftFromVersion(definition,canvas,definition.revision)
      priorNodes.current=definition.nodes
      savedDraft.current=next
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
      setDraft(current=>current?{...current,references:current.references.length?
        current.references.map((ref,index)=>index===0?{...ref,objectId:id,connected:true}:ref):
        [{nodeId:crypto.randomUUID(),objectId:id,connected:true}]}:current)
    }catch(error){setMessage(error instanceof Error?error.message:'图片上传失败。')}
    finally{setBusy(false)}
  }
  const save=async()=>{
    if(!draft||busy||!canSave)return
    setBusy(true);setMessage('')
    try{
      const workflowOutputs=draft.workflowOutputs===undefined?{}:
        {workflowOutputs:declaredPorts.map(({output})=>({...output,name:output.name.trim()}))}
      if(!pending.current&&metadataOnly){
        pending.current={key:crypto.randomUUID(),metadataOnly:true,body:{name:draft.name.trim(),...workflowOutputs,
          expectedRevision:draft.revision,expectedCanvasRevision:canvas.document.revision}}
      }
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
          ...(draft.extraPrompts??[]).map(item=>node('asset.text@1',item.id,{text:item.text})),
          ...draft.references.map(ref=>node('asset.image@1',ref.nodeId,{})),
          node('ai.image.generate@1',draft.ids[2],modelParameters(draft.ids[2]),multi),
          ...draft.generators.map(generator=>node('ai.image.generate@1',generator.nodeId,modelParameters(generator.nodeId))),
          ...draft.outputs.map(output=>({...node('output.canvas@1',output.nodeId,{
            canvasId:canvas.document.id,strategy:output.strategy,
            ...(output.strategy==='target'?{targetId:output.targetId,targetRevision:options.find(option=>option.id===output.targetId)?.revision}:{})
          }),name:output.name?.trim()??''}))]
        const edges:WorkflowDefinitionV2['edges'][number][]=links.flatMap((link,index)=>index===0&&draft.enabled[index]?[{id:`data-${index}`,relationType:'data',
          from:{nodeId:draft.ids[link.from],portId:link.out},to:{nodeId:draft.ids[link.to],portId:link.input}}]:[])
        for(const ref of draft.references.filter(ref=>ref.connected)){
          edges.push({id:multi?`reference-${ref.nodeId}`:'data-1',relationType:'data',from:{nodeId:ref.nodeId,portId:'image'},to:{nodeId:draft.ids[2],portId:'reference'}})
        }
        for(const generator of draft.generators){
          edges.push(...saveCanvasMainPromptLink(generator.mainPromptLink,draft.ids[0]!,generator.nodeId,generator.useMainPrompt))
          if(generator.referenceId)edges.push({id:`ref-${generator.nodeId}`,relationType:'data',from:{nodeId:generator.referenceId,portId:'image'},to:{nodeId:generator.nodeId,portId:'reference'}})
        }
        for(const item of draft.extraPrompts??[]){
          for(const target of item.targets.filter(id=>id===draft.ids[2]||draft.generators.some(generator=>generator.nodeId===id))){
            edges.push({id:`prompt-${item.id}-${target}`,relationType:'data',from:{nodeId:item.id,portId:'text'},to:{nodeId:target,portId:'prompt'}})
          }
        }
        for(const output of draft.outputs.filter(item=>item.connected)){
          edges.push({id:draft.outputs.length===1?'data-2':`output-${output.nodeId}`,relationType:'data',
            from:{nodeId:output.generatorId,portId:'image'},to:{nodeId:output.nodeId,portId:'image'}})
        }
        pending.current={key:crypto.randomUUID(),body:{name:draft.name,nodes,edges,...workflowOutputs,
          ...(multi?{imageSources:draft.references.map(({nodeId,objectId})=>({nodeId,objectId}))}:{imageObjectId:draft.references[0]?.objectId}),
          ...(draft.textId?{textObjectId:draft.textId}:{}),
          expectedCanvasRevision:canvas.document.revision,definitionId:draft.definitionId,expectedRevision:draft.revision}}
      }
      const {key,body,metadataOnly:metadataRequest}=pending.current
      const result=metadataRequest?await (async()=>{
        const definition=await apiClient.patch<WorkflowDefinitionV2>(`${path}/workflows/${encodeURIComponent(draft.definitionId)}`,body,key)
        return {definition,canvas:await apiClient.get<ConnectionCanvas>(path)}
      })():await apiClient.post<{canvas:ConnectionCanvas;definition:WorkflowDefinitionV2}>(`${path}/workflow-authoring`,body,key)
      await onSaved(result.canvas)
      pending.current=null
      setDraft(null);setMessage(compact?'':`已保存 v${result.definition.revision}`)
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
  const generators=draft?[draft.ids[2],...draft.generators.map(generator=>generator.nodeId)]:[]
  const outputSources=generators.map((id,index)=>{
    const schema=index===0&&draft&&draft.references.length>1?3:2
    const port=capability.manifests.find(manifest=>manifest.typeId==='ai.image.generate@1'&&manifest.nodeSchemaVersion===schema)
      ?.outputs.find(output=>output.id==='image')
    return {value:id,label:generators.length>1?`AI Generate ${index+1}`:'AI Generate',dataType:port?.dataType}
  })
  const availablePorts=draft?[
    {id:draft.ids[0]!,type:'asset.text@1',version:2,label:'Text Input'},
    ...(draft.extraPrompts??[]).map(({id},index)=>({id,type:'asset.text@1',version:2,label:`提示词 ${index+2}`})),
    ...draft.references.map(({nodeId:id},index)=>({id,type:'asset.image@1',version:2,label:`参考图 ${index+1}`})),
    ...outputSources.map(({value:id,label},index)=>({id,type:'ai.image.generate@1',version:index===0&&draft.references.length>1?3:2,label})),
  ].flatMap(node=>(capability.manifests.find(manifest=>manifest.typeId===node.type&&manifest.nodeSchemaVersion===node.version)?.outputs??[])
    .map(port=>({key:JSON.stringify([node.id,port.id]),nodeId:node.id,port,label:`${node.label} · ${port.name}`}))):[]
  const declaredPorts=(draft?.workflowOutputs??[]).flatMap(output=>{
    const source=availablePorts.find(item=>item.nodeId===output.nodeId&&item.port.id===output.portId)
    return source?[{output,sourceLabel:source.label,dataType:source.port.dataType}]:[]
  })
  const outputChoices=availablePorts.filter(item=>!declaredPorts.some(({output})=>item.nodeId===output.nodeId&&item.port.id===output.portId))
  const invalidOutputName=declaredPorts.some(({output})=>!output.name.trim())
  const metadataOnly=Boolean(draft&&savedDraft.current&&(['prompt','textId','extraPrompts','references','generators','outputs','enabled'] as const)
    .every(field=>draft[field]===savedDraft.current?.[field]))
  const canSave=Boolean(ready&&draft?.name.trim()&&!invalidOutputName&&(metadataOnly||draft&&!missingText&&
    !draft.references.some(missingImage)&&!draft.generators.some(generator=>generator.referenceId&&
      !draft.references.some(ref=>ref.nodeId===generator.referenceId)&&!generators.includes(generator.referenceId))&&
    !draft.outputs.some(output=>output.strategy==='target'&&!output.targetId)))
  const form=<section className="canvas-side-section canvas-workflow-binding" aria-label="编辑 Workflow">
    {!compact&&!draft&&existing.filter(binding=>binding.workflowDefinitionId===selectedId).map(binding=><Button key={binding.workflowDefinitionId} type="button" disabled={busy||!ready} onClick={()=>void edit(binding.workflowDefinitionId)}>编辑 Workflow</Button>)}
    {draft&&<>
      <label className="canvas-field">Workflow 名称<input value={draft.name} disabled={disabled} onChange={event=>update({name:event.target.value})}/></label>
      {textOptions.length>0&&<label className="canvas-field">文本来源<Select label="文本来源" value={draft.textId||'manual'} disabled={disabled}
        onValueChange={value=>update({textId:value==='manual'?'':value})}
        options={[{value:'manual',label:'手动输入'},...textOptions.map(object=>({value:object.id,label:String((object.content as {name?:string}).name??object.id)}))]}/></label>}
      {!draft.textId&&<label className="canvas-field">Text Input<textarea value={draft.prompt} disabled={disabled} onChange={event=>update({prompt:event.target.value})}/></label>}
      {(draft.extraPrompts??[]).map((item,index)=><div className="canvas-field" key={item.id}>
        <label>提示词 {index+2}<textarea value={item.text} disabled={disabled} onChange={event=>{
          const text=event.target.value
          update({extraPrompts:draft.extraPrompts?.map(prompt=>prompt.id===item.id?{...prompt,text}:prompt)})
        }}/></label>
        <div className="d02-actions">
          {[-1,1].map(delta=><Button key={delta} type="button" variant="outline" size="sm"
            disabled={disabled||index+delta<0||index+delta>=(draft.extraPrompts?.length??0)} onClick={()=>{
              const prompts=[...(draft.extraPrompts??[])]
              const other=prompts[index+delta]!
              prompts[index+delta]=item
              prompts[index]=other
              update({extraPrompts:prompts})
            }}>{delta<0?'上移':'下移'}</Button>)}
          <Button type="button" variant="ghost" size="sm" disabled={disabled}
            onClick={()=>update({extraPrompts:draft.extraPrompts?.filter(prompt=>prompt.id!==item.id)})}>移除</Button>
        </div>
      </div>)}
      <Button type="button" variant="outline" disabled={disabled} onClick={()=>update({
        extraPrompts:[...(draft.extraPrompts??[]),{id:crypto.randomUUID(),text:'',targets:[draft.ids[2],...draft.generators.map(item=>item.nodeId)]}],
      })}>添加提示词来源</Button>
      {draft.references.map((ref,index)=><div className="canvas-field" key={ref.nodeId}>
        <label>{draft.references.length>1?`参考图 ${index+1}`:'Image Input'}
          <Select label={index===0?'选择参考图':`选择参考图 ${index+1}`} value={ref.objectId} placeholder="选择项目图片" disabled={disabled}
            onValueChange={objectId=>updateReference(ref.nodeId,{objectId})}
            options={eligibleOptions.filter(object=>!draft.references.some(other=>other.nodeId!==ref.nodeId&&other.objectId===object.id))
              .map(object=>({value:object.id,label:String((object.content as {name?:string}).name??object.id)}))}/>
        </label>
        {<div className="execution-actions">
          <Button type="button" aria-label={`上移参考图 ${index+1}`} disabled={disabled||index===0} onClick={()=>moveReference(index,-1)}>上移</Button>
          <Button type="button" aria-label={`下移参考图 ${index+1}`} disabled={disabled||index===draft.references.length-1} onClick={()=>moveReference(index,1)}>下移</Button>
          <Button type="button" aria-label={`移除参考图 ${index+1}`} disabled={disabled}
            onClick={()=>update({references:draft.references.filter(other=>other.nodeId!==ref.nodeId),
              generators:draft.generators.map(item=>item.referenceId===ref.nodeId?{...item,referenceId:''}:item)})}>移除</Button>
        </div>}
      </div>)}
      {draft.references.length<maxReferences&&<Button type="button" disabled={disabled}
        onClick={()=>update({references:[...draft.references,{nodeId:crypto.randomUUID(),objectId:'',connected:true}]})}>添加参考图（选填）</Button>}
      {<label className="canvas-field">上传参考图<input aria-label="上传参考图" type="file" accept="image/png,image/jpeg" disabled={disabled||!ready}
        onChange={event=>{const file=event.currentTarget.files?.[0];event.currentTarget.value='';if(file)void upload(file)}}/></label>}
      <p>AI Generate · {(priorNodes.current.find(node=>node.id===draft.ids[2])?.parameters as {model?:string}|null)?.model??capability.model}</p>
      {draft.generators.map((generator,index)=><div className="canvas-field" key={generator.nodeId}>
        <label>AI Generate {index+2} · 参考来源
          <Select label={`AI Generate ${index+2} 参考来源`} value={generator.referenceId||'none'} disabled={disabled}
            onValueChange={referenceId=>update({generators:draft.generators.map(item=>item.nodeId===generator.nodeId?{...item,referenceId:referenceId==='none'?'':referenceId}:item)})}
            options={[{value:'none',label:'无参考图'},...draft.references.map((item,i)=>({value:item.nodeId,label:`参考图 ${i+1}`})),
              ...[draft.ids[2],...draft.generators.slice(0,index).map(item=>item.nodeId)].map((id,i)=>({value:id,label:`AI Generate ${i+1} 的结果`}))]}/>
        </label>
        <label className="canvas-field">
          <input type="checkbox" checked={generator.useMainPrompt} disabled={disabled} onChange={event=>{
            const useMainPrompt=event.target.checked
            update({generators:draft.generators.map(item=>item.nodeId===generator.nodeId?{...item,useMainPrompt}:item)})
          }}/>使用主提示词
          <small>勾选后，将主提示词接到这个生成节点。</small>
        </label>
        <Button type="button" disabled={disabled} onClick={()=>update({
          generators:draft.generators.filter(item=>item.nodeId!==generator.nodeId)
            .map(item=>item.referenceId===generator.nodeId?{...item,referenceId:draft.references[0]?.nodeId??''}:item),
          outputs:draft.outputs.map(item=>item.generatorId===generator.nodeId?{...item,generatorId:draft.ids[2]}:item),
        })}>移除 AI Generate {index+2}</Button>
      </div>)}
      {((capability.maxGenerators??1)>1||draft.generators.length>0)&&<Button type="button" disabled={disabled||draft.generators.length+1>=(capability.maxGenerators??1)}
        onClick={()=>update({generators:[...draft.generators,{nodeId:crypto.randomUUID(),referenceId:draft.references[0]?.nodeId??'',useMainPrompt:true}]})}>添加 AI Generate</Button>}
      <ul className="workflow-output-nodes" aria-label="画布写回">{draft.outputs.map((output,index)=>{
        const label=draft.outputs.length===1?'Output':`Output ${index+1}`
        const source=outputSources.find(item=>item.value===output.generatorId)
        const connectedSource=output.connected?source:undefined
        const description=output.strategy==='target'?'替换所选图层的内容。':
          output.strategy==='history'?'结果保留在运行记录中。':'在画布新增结果图层。'
        return <li key={output.nodeId}>
          <WorkflowOutputNode index={draft.outputs.length>1?index:undefined} kind={workflowOutputKind(connectedSource?.dataType)}
            status={<span className="workflow-output-status" aria-live="polite">{connectedSource?'未执行':'等待连接'}</span>}
            actions={draft.outputs.length>1&&<Button type="button" variant="ghost" aria-label={`移除 Output ${index+1}`} disabled={disabled}
              onClick={()=>update({outputs:draft.outputs.filter(item=>item.nodeId!==output.nodeId)})}>移除</Button>}>
            <div className="workflow-output-fields">
              <label className="canvas-field">输出名称<input className="workspace-field" aria-label={`${label} 名称`} maxLength={160}
                value={output.name??''} placeholder={label} disabled={disabled}
                onChange={event=>updateOutput(output.nodeId,{name:event.target.value})}/></label>
              {draft.generators.length>0?<label className="canvas-field">数据来源
                <Select label={`Output ${index+1} 生成来源`} value={connectedSource?.value??''} placeholder="未连接"
                  disabled={disabled||!output.connected} onValueChange={generatorId=>updateOutput(output.nodeId,{generatorId})} options={outputSources}/>
              </label>:<div className="workflow-output-field"><span>数据来源</span><span>{connectedSource?.label??'未连接'}</span></div>}
              <label className="canvas-field workflow-output-link">
                <input type="checkbox" aria-label={`连接 ${label} 输入`} checked={output.connected} disabled={disabled}
                  onChange={event=>updateOutput(output.nodeId,{connected:event.target.checked})}/>连接输入
              </label>
              <label className="canvas-field">写回方式
                <Select label={index===0?'写回方式':`写回方式 ${index+1}`} value={output.strategy} disabled={disabled}
                  onValueChange={strategy=>updateOutput(output.nodeId,{strategy})}
                  options={[{value:'auto',label:'自动创建'},{value:'target',label:'绑定已有对象'},{value:'history',label:'仅保留运行历史'}]}/>
              </label>
              {output.strategy==='target'&&<label className="canvas-field">输出目标
                <Select label={index===0?'选择输出目标':`选择输出目标 ${index+1}`} value={output.targetId} disabled={disabled}
                  onValueChange={targetId=>updateOutput(output.nodeId,{targetId})}
                  options={options.filter(object=>!draft.references.some(ref=>ref.objectId===object.id)&&
                    !draft.outputs.some(item=>item.nodeId!==output.nodeId&&item.strategy==='target'&&item.targetId===object.id))
                    .map(object=>({value:object.id,label:String((object.content as {name?:string}).name??object.id)}))}/>
              </label>}
              <div className="workflow-output-field"><span>输出说明</span><span>{description}</span></div>
            </div>
          </WorkflowOutputNode>
        </li>
      })}</ul>
      {outputChoices.length>0&&<Select label="设为 Workflow 输出" value="" placeholder="设为 Workflow 输出" disabled={disabled}
        options={outputChoices.map(item=>({value:item.key,label:item.label}))} onValueChange={key=>{
          const source=outputChoices.find(item=>item.key===key)
          if(source)update({workflowOutputs:[...(draft.workflowOutputs??[]),{nodeId:source.nodeId,portId:source.port.id,name:source.label}]})
        }}/>}
      <WorkflowPortOutputSettings outputs={declaredPorts} disabled={disabled}
        onRename={(output,name)=>update({workflowOutputs:draft.workflowOutputs?.map(item=>item===output?{...item,name}:item)})}
        onRemove={output=>update({workflowOutputs:draft.workflowOutputs?.filter(item=>item!==output)})}/>
      <fieldset disabled={disabled}><legend>连接端口</legend>{links.map((link,index)=>index===1?
        draft.references.map((ref,i)=><label key={ref.nodeId} className="canvas-field">
          <input type="checkbox" checked={ref.connected} onChange={event=>updateReference(ref.nodeId,{connected:event.target.checked})}/>
          {draft.references.length>1?`参考图 ${i+1} → AI Generate`:link.label}
        </label>):<label key={link.label} className="canvas-field">
          <input type="checkbox" checked={draft.enabled[index]} onChange={event=>update({enabled:draft.enabled.map((value,i)=>i===index?event.target.checked:value)})}/>
          {link.label}
        </label>)}</fieldset>
      <Button type="button" disabled={busy||!canSave} onClick={()=>void save()}>{pending.current?'重试保存':'保存新版本'}</Button>
      <Button type="button" disabled={disabled} onClick={()=>setDraft(null)}>取消编辑</Button>
    </>}
    {message&&<p role="status">{message}</p>}
  </section>
  if(!compact)return form
  const name=canvasDefinitions.get(selectedId??'')??'Workflow'
  return <>
    <Button ref={editorTrigger} type="button" variant="ghost" size="icon-sm" title="编辑 Workflow" aria-label={`编辑 ${name}`}
      disabled={busy||!ready||!selectedId} onClick={()=>{if(selectedId)void edit(selectedId)}}><PenLine size={16} aria-hidden="true"/></Button>
    <Dialog.Root open={Boolean(draft)} onOpenChange={open=>{if(!open&&!disabled)setDraft(null)}}>
      <Dialog.Portal>
        <Dialog.Overlay className="workflow-manager-overlay"/>
        <Dialog.Content className="workflow-manager-dialog" aria-describedby={undefined} onCloseAutoFocus={event=>{
          if(editorTrigger.current){event.preventDefault();editorTrigger.current.focus()}
        }}>
          <header><Dialog.Title>编辑 Workflow</Dialog.Title></header>
          <div className="workflow-manager-dialog-body">{form}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
    {!draft&&message&&<p className="canvas-workflow-action-error" role="alert">{message}</p>}
  </>
}

import { MaterialThumbnail } from '@/server-mode/MaterialThumbnail'
import { GenerationSpinner } from '@/components/ui/generation-spinner'
import { isWorkflowImageSize, supportsImageSizeSelection, workflowImageSizes, workflowImageQualityOptions, workflowImageRatios, workflowImageRatioOptions, type WorkflowImageSize } from '@/infrastructure/repository/workflow-image-sizes'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { ArrowUp, ImagePlus, FileInput, Pause, Play, Sparkles, Square, Type, X } from 'lucide-react'
import { DropdownMenu, Popover, Tooltip } from 'radix-ui'
import { Button } from '@/components/ui/button'
import { AgentOptionButton } from './AgentOptionButton'
import { parseCanvasRatio } from '@/infrastructure/repository/canvas-generation'
import { agentCommands, findAgentCommandQuery, type AgentCommand, type AgentModels, type GenerationType } from './agent-commands'

export type ReferencedObject={id?:string;name:string;kind:'image'|'text';materialId?:string;previewUrl?:string;source?:'canvas'|'reply'|'upload'}
export type { GenerationType } from './agent-commands'
export type AgentTaskOptions={
 productionSource?:string
 generationType?:GenerationType
 modelId?:string
 imageCount?:number
 imageSize?:WorkflowImageSize
 aspectRatio?:string
 contextObjectId?:string
 referenceMaterialId?:string
 referenceObjectId?:string
}

export type AgentRunControls={
 canPause?:boolean
 pauseDisabled?:boolean
 pauseTitle?:string
 canResume?:boolean
 resumeDisabled?:boolean
 canCancel:boolean
 cancelDisabled?:boolean
 onPause?:()=>void
 onResume?:()=>void
 onCancel:()=>void
}

export type ComposerOptions={
 commandModels?:AgentModels|null
 pendingOptions?:AgentTaskOptions|null
 toolItems?:ReactNode
 projectId?:string
 referencedObject?:ReferencedObject|null
 canvasImages?:ReferencedObject[]
 onUploadReferenceImage?:(file:File)=>Promise<ReferencedObject>
 onReference?:(object:ReferencedObject)=>void
 onClearReference?:()=>void
}
const autoOption={value:'auto',label:'自动'}
const imageCounts=[autoOption,...[1,2,3,4].map(count=>({value:String(count),label:`${count} 张`}))]
const imageRatios=[autoOption,...workflowImageRatioOptions]

export function AgentComposer({label,value,onChange,onSend,disabled,readOnly,commandModels,pendingOptions,
 canvasImages,onUploadReferenceImage,onReference,toolItems,referencedObject:draftReference,projectId,onClearReference,generating=false,sendLabel='发送',runControls}:ComposerOptions&{
 label:string;value:string;onChange:(value:string)=>void;onSend:(options:AgentTaskOptions)=>void|Promise<boolean>;disabled:boolean;readOnly?:boolean;sendLabel?:string;generating?:boolean;runControls?:AgentRunControls|null
}){
 const [tool,setTool]=useState<AgentCommand|null>(null),[modelSettings,setModelSettings]=useState<AgentCommand|null>(null)
 const [modelChoice,setModelChoice]=useState('auto'),[imageCount,setImageCount]=useState<number|undefined>(1)
 const [imageSize,setImageSize]=useState<WorkflowImageSize>(),[aspectRatio,setAspectRatio]=useState<string|undefined>(undefined)
 const [query,setQuery]=useState<ReturnType<typeof findAgentCommandQuery>>(null),[active,setActive]=useState(0)
 const [submitting,setSubmitting]=useState(false)
 const [referenceOpen,setReferenceOpen]=useState(false),[uploading,setUploading]=useState(false)
 const imageInput=useRef<HTMLInputElement>(null),uploadEpoch=useRef(0)
 useEffect(()=>()=>{uploadEpoch.current++},[projectId])
 const composing=useRef(false),textarea=useRef<HTMLTextAreaElement>(null),submitLock=useRef(false)
 const fileInput=useRef<HTMLInputElement>(null)
 const [sourceFile,setSourceFile]=useState<{name:string;text:string}|null>(null)
 if(sourceFile&&draftReference)setSourceFile(null)
 const [importError,setImportError]=useState('')
 const listId=useId()
 const enabled=commandModels!==undefined
 const locked=Boolean(readOnly||submitting||uploading)
 const generationType=pendingOptions?pendingOptions.generationType:tool?.generationType
 // A retry sends the stored request, independent of subsequent canvas selection.
 const referencedObject=pendingOptions?.generationType==='text'&&draftReference?.kind==='image'?null:draftReference
 const incompatibleImage=!pendingOptions&&generationType==='text'&&referencedObject?.kind==='image'
 const image=generationType==='image',ratio=pendingOptions?pendingOptions.aspectRatio:aspectRatio
 const custom=image&&ratio!==undefined&&!workflowImageRatios.includes(ratio)
 const invalidRatio=!pendingOptions&&custom&&parseCanvasRatio(ratio)===null
 const configuredModel=commandModels?.[image?'image':'text']
 const selectedModel=pendingOptions?pendingOptions.modelId:modelChoice===configuredModel?configuredModel:undefined
 const modelOption=selectedModel??configuredModel
 const showModel=Boolean(image||modelSettings||pendingOptions?.modelId)
 const showSize=image&&(supportsImageSizeSelection(configuredModel)||pendingOptions?.imageSize!==undefined)
 const matches=query&&commandModels?agentCommands.filter(command=>command.available(commandModels)&&[command.id,command.label,command.description].some(text=>text.includes(query.query))):[]
 const menuOpen=!locked&&matches.length>0
 function updateQuery(input:HTMLTextAreaElement){
  if(!enabled||locked||composing.current)return
  setQuery(findAgentCommandQuery(input.value,input.selectionStart,input.selectionEnd))
  setActive(0)
 }
 function clearTool(){
  setTool(null);setImageCount(1);setImageSize(undefined);setAspectRatio(undefined);setModelChoice('auto')
 }
 function pick(command:AgentCommand){
  if(!query)return
  if(command.kind==='settings')setModelSettings(command)
  else if(tool?.id!==command.id){clearTool();setSourceFile(null);setTool(command)}
  onChange(value.slice(0,query.start)+value.slice(query.end))
  const caret=query.start
  setQuery(null)
  requestAnimationFrame(()=>{textarea.current?.focus();textarea.current?.setSelectionRange(caret,caret)})
 }
 async function submit(){
  if(disabled||uploading||invalidRatio||incompatibleImage||composing.current||menuOpen||submitLock.current)return
  submitLock.current=true;setSubmitting(true)
  try{
   if(await onSend(pendingOptions??{
    ...(sourceFile?{productionSource:sourceFile.text}:{}),generationType,modelId:showModel?selectedModel:undefined,
    contextObjectId:referencedObject?.id,
    ...(referencedObject?.kind==='image'?{referenceObjectId:referencedObject.id,referenceMaterialId:referencedObject.materialId}:{}),
    ...(image?{imageCount,imageSize:showSize?imageSize:undefined,aspectRatio}:{}),
   })){
    clearTool();setModelSettings(null);setQuery(null);setSourceFile(null)
   }
  }finally{submitLock.current=false;setSubmitting(false)}
 }
 return <div className="canvas-agent-composer-wrap">
  {(showModel||image)&&<div className="canvas-agent-options" role="group" aria-label="生成设置">
   {showModel&&<AgentOptionButton label="Agent 模型" value={selectedModel??'auto'} disabled={locked}
    options={[autoOption,...(modelOption?[{value:modelOption,label:modelOption}]:[])]} onValueChange={setModelChoice}/>}
   {image&&<AgentOptionButton label="生成图片数量" value={String((pendingOptions?pendingOptions.imageCount:imageCount)??'auto')} disabled={locked} options={imageCounts} onValueChange={value=>setImageCount(value==='auto'?undefined:Number(value))}/>}
   {showSize&&<AgentOptionButton label="图片分辨率" value={(pendingOptions?pendingOptions.imageSize:imageSize)??workflowImageSizes[0]} disabled={locked}
    options={workflowImageQualityOptions} onValueChange={value=>{if(isWorkflowImageSize(value))setImageSize(value)}}/>}
   {image&&<AgentOptionButton label="图片比例" value={custom?'custom':ratio??'auto'} disabled={locked} options={imageRatios}
    onValueChange={value=>setAspectRatio(value==='auto'?undefined:value==='custom'?'':value)}/>}
  </div>}
  {custom&&<input className="canvas-agent-custom-ratio" aria-label="自定义图片比例" aria-invalid={Boolean(ratio&&invalidRatio)} placeholder="宽:高" title="1:4 至 4:1，例如 5:4" maxLength={9}
     value={ratio} readOnly={locked} onChange={event=>setAspectRatio(event.target.value.trim().replace('：',':'))}/>}
  <Popover.Root open={menuOpen} onOpenChange={open=>{if(!open)setQuery(null)}} modal={false}>
   <Popover.Anchor asChild>
  <form className="canvas-agent-composer" onSubmit={event=>{event.preventDefault();void submit()}}>
   {(tool||modelSettings||pendingOptions?.generationType)&&<div className="canvas-agent-command-tags">
    {(tool||pendingOptions?.generationType)&&<span>{tool?.label??(generationType==='image'?'创建图片':'文本创作')}{!locked&&<Button type="button" size="icon-xs" variant="ghost" aria-label="移除创作工具" onClick={()=>{clearTool();textarea.current?.focus()}}><X size={14}/></Button>}</span>}
    {modelSettings&&<span>{modelSettings.label}{!locked&&<Button type="button" size="icon-xs" variant="ghost" aria-label="关闭模型设置" onClick={()=>{setModelSettings(null);if(!image)setModelChoice('auto');textarea.current?.focus()}}><X size={14}/></Button>}</span>}
   </div>}
   {referencedObject&&<div className="canvas-agent-reference">
    {referencedObject.kind==='text'?<Type size={18}/>:referencedObject.previewUrl?<img src={referencedObject.previewUrl} alt=""/>:projectId&&referencedObject.materialId?<MaterialThumbnail projectId={projectId} materialId={referencedObject.materialId} disabled={locked}/>:null}
    {referencedObject.kind==='image'&&<small className="canvas-agent-reference-badge" title={referencedObject.source==='canvas'?'已自动关联当前选中画布图层，点击右侧 × 可随时移除':undefined}>{referencedObject.source==='canvas'?'已关联选中图层 · 以图生图':'以图生图'}</small>}
    <span>{referencedObject.name}</span>
    <Button type="button" size="icon-xs" variant="ghost" disabled={locked} title={referencedObject.kind==='image'?'移除参考图':'移除参考文本'} aria-label={referencedObject.kind==='image'?'移除参考图':'移除参考文本'} onClick={onClearReference}><X size={14}/></Button>
   </div>}
   <textarea ref={textarea} aria-label={label} placeholder={enabled?'描述你想完成的任务，输入 / 调用工具…':'描述你想做的修改…'} rows={2} maxLength={12000}
    aria-autocomplete={enabled?'list':undefined} aria-controls={menuOpen?listId:undefined} aria-activedescendant={menuOpen?`${listId}-${active}`:undefined}
    value={value} readOnly={locked} onChange={event=>{onChange(event.target.value);updateQuery(event.target)}}
    onCompositionStart={()=>{composing.current=true;setQuery(null)}} onCompositionEnd={event=>{composing.current=false;updateQuery(event.currentTarget)}}
    onKeyDown={event=>{
     if(composing.current||event.nativeEvent.isComposing||event.nativeEvent.keyCode===229)return
     if(menuOpen){
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();setQuery(null);return}
      if(event.key==='ArrowDown'||event.key==='ArrowUp'){
       event.preventDefault()
       const next=(active+(event.key==='ArrowDown'?1:matches.length-1))%matches.length
       setActive(next);document.getElementById(`${listId}-${next}`)?.scrollIntoView({block:'nearest'});return
      }
      if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();pick(matches[active]??matches[0]!);return}
      if(event.key==='Tab')setQuery(null)
     }
     if(event.key!=='Enter'||event.shiftKey)return
     event.preventDefault();event.currentTarget.form?.requestSubmit()
   }}/>
   {sourceFile&&<div className="canvas-agent-reference"><span>{sourceFile.name}</span><Button type="button" size="icon-xs" variant="ghost" aria-label="移除策划文本" onClick={()=>setSourceFile(null)}><X/></Button></div>}
   {importError&&<small role="alert">{importError}</small>}
   {incompatibleImage&&<small role="alert">文本创作（/text）不支持引用图片素材，请先移除图片引用或取消 /text 改用普通对话。</small>}
   <div className="canvas-agent-composer-footer">
    {enabled&&!image&&<><input hidden type="file" accept=".txt,.md,text/plain,text/markdown" ref={fileInput} onChange={async e=>{
      const file=e.target.files?.[0];e.target.value='';if(!file)return
      try{if(file.size>192000)throw Error('策划文本最多 48,000 字。')
        const text=(await file.text()).trim()
        if(!text||text.length>48000||text.includes('\u0000'))throw Error('请选择 1 至 48,000 字的纯文本或 Markdown 文件。')
        clearTool();onClearReference?.();setSourceFile({name:file.name,text});setImportError('')
        if(!value.trim())onChange('请将导入的策划拆解为任务清单并添加到制作画布。')
      }catch(cause){setImportError(cause instanceof Error?cause.message:'文件读取失败。')}
    }}/><Button type="button" variant="ghost" size="icon-sm" disabled={locked} title="导入策划文本" aria-label="导入策划文本" onClick={()=>fileInput.current?.click()}><FileInput size={16}/></Button></>}

    {canvasImages&&onReference&&<>
     <Popover.Root open={referenceOpen} onOpenChange={setReferenceOpen}>
      <Popover.Trigger asChild><Button type="button" size="icon-sm" variant="ghost" aria-label="添加参考图" title="添加参考图（以图生图）" disabled={locked}>{uploading?<GenerationSpinner size={16}/>:<ImagePlus size={16}/>}</Button></Popover.Trigger>
      <Popover.Portal><Popover.Content side="top" align="start" collisionPadding={8} sideOffset={6} className="director-image-picker" aria-label="添加参考图"
       onCloseAutoFocus={event=>{event.preventDefault();textarea.current?.focus()}}>
       {onUploadReferenceImage&&<Button type="button" size="sm" variant="outline" onClick={()=>{setReferenceOpen(false);imageInput.current?.click()}}>上传本地图片</Button>}
       <strong>选择画布图片</strong>
       {canvasImages.length===0&&<small>当前画布暂无可选图片</small>}
       {canvasImages.map(img=>{
        const action=(thumbnail?:ReactNode)=><Button type="button" variant="ghost" disabled={locked} onClick={()=>{setImportError('');onReference(img);setReferenceOpen(false)}}>{thumbnail}<span>{img.name}</span></Button>
        return <div className="director-image-choice" key={img.id}>{projectId&&img.materialId?<MaterialThumbnail projectId={projectId} materialId={img.materialId} disabled={locked} renderAction={action}/>:action()}</div>
       })}
      </Popover.Content></Popover.Portal>
     </Popover.Root>
     {onUploadReferenceImage&&<input hidden ref={imageInput} type="file" accept=".png,.jpg,.jpeg,.webp" onChange={async event=>{
       const file=event.target.files?.[0];event.target.value='';if(!file)return
       const epoch=++uploadEpoch.current
       try{
         if(!['image/png','image/jpeg','image/webp'].includes(file.type)||!file.size||file.size>50*1024*1024)throw Error('请选择不超过 50 MiB 的 PNG、JPEG 或 WebP 图片。')
         setImportError('');setUploading(true)
         const img=await onUploadReferenceImage(file)
         if(epoch===uploadEpoch.current){onReference(img);textarea.current?.focus()}
       }catch(error){if(epoch===uploadEpoch.current)setImportError(error instanceof Error?error.message:'参考图上传失败。')}
       finally{if(epoch===uploadEpoch.current)setUploading(false)}
     }}/>}
    </>}
    {toolItems&&<DropdownMenu.Root modal={false}>
     <DropdownMenu.Trigger asChild>
      <Button type="button" variant="ghost" size="icon-sm" className="canvas-agent-tools-trigger" aria-label="AI 资产处理" title="AI 资产处理">
       <Sparkles size={16} aria-hidden="true"/>
      </Button>
     </DropdownMenu.Trigger>
     <DropdownMenu.Portal>
      <DropdownMenu.Content className="canvas-file-menu canvas-topbar-menu" align="start" side="top" sideOffset={8} collisionPadding={10} aria-label="AI 资产处理">
       {toolItems}
      </DropdownMenu.Content>
     </DropdownMenu.Portal>
    </DropdownMenu.Root>}
    {runControls?<Tooltip.Provider delayDuration={200}><div className={`director-run-controls canvas-agent-send-controls${runControls.canPause||runControls.canResume?' is-split':''}`} role="group" aria-label="任务操作">
     {runControls.canPause&&<Tooltip.Root>
      <Tooltip.Trigger asChild><Button type="button" variant="ghost" size="icon" className="canvas-agent-send-control" data-action="pause" aria-label="暂停" title={runControls.pauseTitle??'暂停'} disabled={runControls.pauseDisabled} onClick={runControls.onPause}><Pause size={15} aria-hidden="true"/></Button></Tooltip.Trigger>
      <Tooltip.Portal><Tooltip.Content className="director-tooltip" side="top" sideOffset={6} collisionPadding={8}>{runControls.pauseTitle??'暂停'}</Tooltip.Content></Tooltip.Portal>
     </Tooltip.Root>}
     {!runControls.canPause&&runControls.canResume&&<Tooltip.Root>
      <Tooltip.Trigger asChild><Button type="button" variant="ghost" size="icon" className="canvas-agent-send-control is-resume" data-action="resume" aria-label="继续" title="继续" disabled={runControls.resumeDisabled} onClick={runControls.onResume}><Play size={15} aria-hidden="true"/></Button></Tooltip.Trigger>
      <Tooltip.Portal><Tooltip.Content className="director-tooltip" side="top" sideOffset={6} collisionPadding={8}>继续</Tooltip.Content></Tooltip.Portal>
     </Tooltip.Root>}
     {(runControls.canPause||runControls.canResume)&&runControls.canCancel&&<span className="canvas-agent-send-divider" aria-hidden="true"/>}
     {runControls.canCancel&&<Tooltip.Root>
      <Tooltip.Trigger asChild><Button type="button" variant="ghost" size="icon" className="canvas-agent-send-control is-cancel" data-action="cancel" aria-label="取消" title="取消" disabled={runControls.cancelDisabled} onClick={runControls.onCancel}><Square size={13} aria-hidden="true"/></Button></Tooltip.Trigger>
      <Tooltip.Portal><Tooltip.Content className="director-tooltip" side="top" sideOffset={6} collisionPadding={8}>取消</Tooltip.Content></Tooltip.Portal>
     </Tooltip.Root>}
    </div></Tooltip.Provider>:<Button type="submit" size="icon" aria-label={generating||submitting?'发送中…':sendLabel} title={generating||submitting?'发送中…':sendLabel} disabled={disabled||uploading||submitting||incompatibleImage||Boolean(invalidRatio)}>{generating||submitting?<GenerationSpinner size={18}/>:<ArrowUp size={18}/>}</Button>}
   </div>
  </form>
   </Popover.Anchor>
   <Popover.Portal>
    <Popover.Content className="canvas-agent-command-menu" side="top" sideOffset={6} align="start" collisionPadding={8}
     onOpenAutoFocus={event=>event.preventDefault()} onCloseAutoFocus={event=>event.preventDefault()}
     onEscapeKeyDown={event=>{if(composing.current||event.isComposing)event.preventDefault()}}>
     <div id={listId} role="listbox" aria-label="快捷指令">
      {matches.map((command,index)=><button id={`${listId}-${index}`} key={command.id} type="button" role="option" tabIndex={-1}
       aria-selected={index===active} onPointerMove={()=>setActive(index)} onMouseDown={event=>event.preventDefault()} onClick={()=>pick(command)}>
       <span><strong>{command.label}</strong><code>/{command.id}</code></span><small>{command.description}</small>
      </button>)}
     </div>
    </Popover.Content>
   </Popover.Portal>
  </Popover.Root>
 </div>
}

import { GenerationSpinner } from '@/components/ui/generation-spinner'
import { isWorkflowImageSize, workflowImageSizes, workflowImageQualityOptions, workflowImageRatios, workflowImageRatioOptions, type WorkflowImageSize } from '@/infrastructure/repository/workflow-image-sizes'
import type { ReactNode } from 'react'
import { ArrowUp, Sparkles, X } from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import { Button } from '@/components/ui/button'
import { AgentOptionButton } from './AgentOptionButton'
import { parseCanvasRatio } from '@/infrastructure/repository/canvas-generation'

export const defaultAgentImageRatio='16:9'
export type GenerationType='image'|'text'
export type ComposerOptions={
 modelControl?:ReactNode
 toolItems?:ReactNode
 imageSize?:WorkflowImageSize
 onImageSizeChange?:(value:WorkflowImageSize)=>void
 aspectRatio?:string
 onAspectRatioChange?:(value:string|undefined)=>void
 referenceImage?:{id:string;name:string}|null
 onClearReference?:()=>void
}
const generationOptions=[
 {value:'image',label:'图片'},{value:'text',label:'文本'},
 ...[['3d','3D资产'],['video','视频'],['gif','动图'],['audio','音频']].map(([value,label])=>({value,label:`${label}（TBD）`,disabled:true})),
]
const autoOption={value:'auto',label:'自动'}
const imageCounts=[autoOption,...[1,2,3,4].map(count=>({value:String(count),label:`${count} 张`}))]
const imageRatios=[autoOption,...workflowImageRatioOptions]

export function AgentComposer({label,value,onChange,onSend,disabled,readOnly,generationType,onGenerationTypeChange,imageCount,onImageCountChange,
 modelControl,toolItems,imageSize,onImageSizeChange,aspectRatio,onAspectRatioChange,referenceImage,onClearReference,generating=false,sendLabel='发送'}:ComposerOptions&{
 label:string;value:string;onChange:(value:string)=>void;onSend:()=>void;disabled:boolean;readOnly?:boolean;sendLabel?:string;generating?:boolean
 generationType?:GenerationType;onGenerationTypeChange?:(type:GenerationType)=>void;imageCount?:number;onImageCountChange?:(count:number|undefined)=>void
}){
 const image=generationType!=='text',custom=aspectRatio!==undefined&&!workflowImageRatios.includes(aspectRatio)
 const invalidRatio=image&&onAspectRatioChange&&custom&&parseCanvasRatio(aspectRatio)===null
 return <div className="canvas-agent-composer-wrap">
  {(modelControl||onGenerationTypeChange)&&<div className="canvas-agent-options" role="group" aria-label="生成设置">
   {modelControl}
   {onGenerationTypeChange&&<AgentOptionButton label="生成类型" value={generationType??'image'} disabled={readOnly} options={generationOptions}
    onValueChange={value=>{if(value==='image'||value==='text')onGenerationTypeChange(value)}}/>}
   {image&&onImageCountChange&&<AgentOptionButton label="生成图片数量" value={imageCount===undefined?autoOption.value:String(imageCount)} disabled={readOnly} options={imageCounts} onValueChange={value=>onImageCountChange(value===autoOption.value?undefined:Number(value))}/>}
   {image&&onImageSizeChange&&<AgentOptionButton label="图片分辨率" value={imageSize??workflowImageSizes[0]} disabled={readOnly}
     options={workflowImageQualityOptions} onValueChange={value=>{if(isWorkflowImageSize(value))onImageSizeChange(value)}}/>}
   {image&&onAspectRatioChange&&<>
    <AgentOptionButton label="图片比例" value={custom?'custom':aspectRatio??autoOption.value} disabled={readOnly} options={imageRatios}
     onValueChange={value=>onAspectRatioChange(value===autoOption.value?undefined:value==='custom'?'':value)}/>
   </>}
  </div>}
  {image&&onAspectRatioChange&&custom&&<input className="canvas-agent-custom-ratio" aria-label="自定义图片比例" aria-invalid={Boolean(aspectRatio&&invalidRatio)} placeholder="宽:高" title="1:4 至 4:1，例如 5:4" maxLength={9}
     value={aspectRatio} readOnly={readOnly} onChange={event=>onAspectRatioChange(event.target.value.trim().replace('：',':'))}/>}
  <form className="canvas-agent-composer" onSubmit={event=>{event.preventDefault();if(!disabled&&!invalidRatio)onSend()}}>
   {image&&referenceImage&&<div className="canvas-agent-reference"><span>{referenceImage.name}</span><Button type="button" size="icon-xs" variant="ghost" disabled={readOnly} aria-label="移除参考图" onClick={onClearReference}><X size={14}/></Button></div>}
   <textarea aria-label={label} placeholder="描述你想做的修改…" rows={2} maxLength={12000} value={value} readOnly={readOnly} onChange={event=>onChange(event.target.value)} onKeyDown={event=>{
    if(event.key!=='Enter'||event.shiftKey||event.nativeEvent.isComposing||event.nativeEvent.keyCode===229)return
    event.preventDefault();event.currentTarget.form?.requestSubmit()
   }}/>
   <div className="canvas-agent-composer-footer">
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
    <Button type="submit" size="icon" aria-label={sendLabel} title={sendLabel} disabled={disabled||Boolean(invalidRatio)}>{generating?<GenerationSpinner size={18}/>:<ArrowUp size={18}/>}</Button>
   </div>
  </form>
 </div>
}

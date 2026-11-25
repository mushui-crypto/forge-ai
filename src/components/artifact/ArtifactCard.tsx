import { FileText, MoreHorizontal } from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import { Button } from '@/components/ui/button'
import { artifactLabels, type ArtifactMetadata } from '@/agent/artifact'

export function ArtifactCard({artifact,onOpen,onCopy,onAdd,onQuote}:{
 artifact:ArtifactMetadata;onOpen:(opener:HTMLElement)=>void;onCopy:()=>void;onAdd?:()=>void;onQuote?:()=>void
}){
 return <section className="artifact-card" aria-label="文本产物">
  <button type="button" className="artifact-card-main" onClick={event=>onOpen(event.currentTarget)}>
   <FileText size={16} aria-hidden="true"/>
   <span><strong>{artifact.title}</strong><small>{artifactLabels[artifact.type]} · 查看全文</small></span>
  </button>
  <p>{artifact.summary}</p>
  <div className="artifact-card-actions">
   {onAdd&&<Button type="button" variant="ghost" size="sm" onClick={onAdd}>添加到画布</Button>}
   {onQuote&&<Button type="button" variant="ghost" size="sm" onClick={onQuote}>引用</Button>}
   <DropdownMenu.Root>
    <DropdownMenu.Trigger asChild><Button type="button" size="icon-xs" variant="ghost" aria-label="更多操作"><MoreHorizontal size={16}/></Button></DropdownMenu.Trigger>
    <DropdownMenu.Portal><DropdownMenu.Content className="canvas-agent-option-popover artifact-more">
     <DropdownMenu.Item onSelect={onCopy}>复制完整内容</DropdownMenu.Item>
    </DropdownMenu.Content></DropdownMenu.Portal>
   </DropdownMenu.Root>
  </div>
 </section>
}

import { useEffect, useState, type ReactNode } from 'react'
import { CircleAlert, Clock3 } from 'lucide-react'
import { Popover } from 'radix-ui'
import { Button } from '@/components/ui/button'
import { GenerationSpinner } from '@/components/ui/generation-spinner'

export function CanvasGenerationStatus({message,loading,detail,children}:{
 message:string
 loading:boolean
 detail?:string
 children?:ReactNode
}){
 const [open,setOpen]=useState(true)
 const [expanded,setExpanded]=useState(false)
 const [hovered,setHovered]=useState(false)

 useEffect(()=>{
  if(!open||expanded||hovered)return
  const timer=window.setTimeout(()=>setOpen(false),3500)
  return ()=>window.clearTimeout(timer)
 },[open,expanded,hovered])

 const Icon=children||detail?CircleAlert:Clock3
 return <>
  <span className="canvas-generation-announcement" role="status">{message}</span>
  <Popover.Root open={open} onOpenChange={next=>{setOpen(next);setExpanded(next)}}>
   <Popover.Trigger asChild>
    <Button className="canvas-generation-status-trigger" size="icon-xs" variant="outline"
     aria-label={`生成状态：${message}`} onPointerDown={event=>event.stopPropagation()} onClick={event=>event.stopPropagation()}>
     {loading?<GenerationSpinner size={14}/>:<Icon aria-hidden/>}
    </Button>
   </Popover.Trigger>
   <Popover.Portal>
    <Popover.Content className="canvas-generation-update" aria-label="生成状态"
     side="bottom" align="start" sideOffset={7} collisionPadding={12}
     onOpenAutoFocus={event=>{if(!expanded)event.preventDefault()}}
     onCloseAutoFocus={event=>{if(!expanded)event.preventDefault()}}
     onPointerEnter={()=>setHovered(true)} onPointerLeave={()=>setHovered(false)}
     onPointerDown={event=>event.stopPropagation()} onClick={event=>event.stopPropagation()}>
     <div>{message}</div>
     {detail&&<div className="canvas-generation-status-detail">{detail}</div>}
     {children}
     <Popover.Arrow className="canvas-generation-status-arrow"/>
    </Popover.Content>
   </Popover.Portal>
  </Popover.Root>
 </>
}

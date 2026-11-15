import { useRef } from 'react'

const minWidth=280
const maxWidth=560

export function CanvasPanelResizeHandle({side,width,onResize}:{
 side:'left'|'right';width:number;onResize:(width:number)=>void
}){
 const drag=useRef<{x:number;width:number}|null>(null)
 const direction=side==='left'?1:-1
 const resize=(value:number)=>onResize(Math.min(maxWidth,Math.max(minWidth,Math.round(value))))
 return <div className={`canvas-panel-resize canvas-panel-resize-${side}`} tabIndex={0} role="separator" aria-orientation="vertical"
  aria-label={side==='left'?'调整左侧栏宽度':'调整右侧栏宽度'} aria-valuemin={minWidth} aria-valuemax={maxWidth} aria-valuenow={width}
  onPointerDown={event=>{
   if(event.button!==0||!event.isPrimary)return
   drag.current={x:event.clientX,width:event.currentTarget.parentElement?.getBoundingClientRect().width??width}
   event.currentTarget.setPointerCapture(event.pointerId)
  }}
  onPointerMove={event=>{
   if(!drag.current||!event.currentTarget.hasPointerCapture(event.pointerId))return
   resize(drag.current.width+(event.clientX-drag.current.x)*direction)
  }}
  onLostPointerCapture={()=>{drag.current=null}}
  onKeyDown={event=>{
   const step=event.shiftKey?40:10
   const next={ArrowLeft:width-step*direction,ArrowRight:width+step*direction,Home:minWidth,End:maxWidth}[event.key]
   if(next===undefined)return
   event.preventDefault()
   event.stopPropagation()
   resize(next)
  }}/>
}

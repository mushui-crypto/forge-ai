import { Check } from 'lucide-react'
import { Popover } from 'radix-ui'
import { useState } from 'react'

export function AgentOptionButton({label,value,options,onValueChange,disabled}:{
 label:string;value:string;options:{value:string;label:string;disabled?:boolean}[];onValueChange:(value:string)=>void;disabled?:boolean
}){
 const [open,setOpen]=useState(false)
 const selected=options.find(option=>option.value===value)?.label
 return <Popover.Root open={open} onOpenChange={setOpen}>
  <Popover.Trigger className="canvas-agent-option" type="button" aria-label={`${label}：${selected??''}`} title={selected} disabled={disabled}>
   <span>{selected}</span>
  </Popover.Trigger>
  <Popover.Portal>
   <Popover.Content className="canvas-agent-option-popover" aria-label={label} side="top" align="start" sideOffset={6} collisionPadding={10}>
    {options.map(option=><button key={option.value} type="button" aria-pressed={option.value===value} disabled={option.disabled} onClick={()=>{
     onValueChange(option.value)
     setOpen(false)
    }}>{option.label}{option.value===value&&<Check size={13}/>}</button>)}
   </Popover.Content>
  </Popover.Portal>
 </Popover.Root>
}

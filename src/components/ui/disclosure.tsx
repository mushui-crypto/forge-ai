import type {ReactNode} from 'react'
import {Collapsible} from 'radix-ui'
import {ChevronRight} from 'lucide-react'
import {Button} from './button'

export function Disclosure({title,children,className=''}:{title:ReactNode;children:ReactNode;className?:string}){
  return <Collapsible.Root className={className}>
    <Collapsible.Trigger asChild><Button className="workspace-disclosure" variant="ghost" size="sm"><ChevronRight size={14}/>{title}</Button></Collapsible.Trigger>
    <Collapsible.Content>{children}</Collapsible.Content>
  </Collapsible.Root>
}

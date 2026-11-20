import {useState} from 'react'
import {cn} from '@/lib/utils'
import './inline-name.css'

type InlineNameEdit = {
  label: string
  onCommit: (value: string) => void
  onCancel: () => void
  onChange?: (value: string) => void
  commitOnBlur?: boolean
  maxLength?: number
  readOnly?: boolean
}

function InlineNameEditor({value,fill,edit}:{value:string;fill:boolean;edit:InlineNameEdit}){
  const [draft,setDraft]=useState(value)
  const sizingText=fill?value:draft
  return <>
    <span className="inline-name-text" aria-hidden="true">{sizingText||'\u00a0'}</span>
    <input
      data-slot="inline-name-input"
      type="text"
      aria-label={edit.label}
      autoFocus
      defaultValue={value}
      maxLength={edit.maxLength}
      readOnly={edit.readOnly}
      onFocus={event=>event.currentTarget.select()}
      onChange={event=>{
        const next=event.currentTarget.value
        if(!fill)setDraft(next)
        edit.onChange?.(next)
      }}
      onBlur={event=>{
        if(!edit.readOnly&&edit.commitOnBlur!==false)edit.onCommit(event.currentTarget.value)
      }}
      onKeyDown={event=>{
        if(edit.readOnly||event.nativeEvent.isComposing)return
        if(event.key==='Enter'||event.key==='Escape'){
          event.preventDefault()
          event.stopPropagation()
          if(event.key==='Escape')edit.onCancel()
          else edit.onCommit(event.currentTarget.value)
        }
      }}
    />
  </>
}

/** The label and editor share a title slot that can fit text or fill its container. */
export function InlineName({value,className,fill=false,selected,edit}:{
  value:string
  className?:string
  fill?:boolean
  selected?:boolean
  edit?:InlineNameEdit
}) {
  return <span data-slot="inline-name" data-fill={fill||undefined} data-selected={selected||undefined} className={cn('inline-name',className)}>
    {edit?<InlineNameEditor value={value} fill={fill} edit={edit}/>:
      <span className="inline-name-text" title={value}>{value||'\u00a0'}</span>}
  </span>
}

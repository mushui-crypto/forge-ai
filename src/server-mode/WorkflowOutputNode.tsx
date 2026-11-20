import type {ReactNode} from 'react'
import {ArrowLeftToLine} from 'lucide-react'
import './workflow-output-node.css'

export type WorkflowOutputKind='Image'|'Video'|'Text'|'Audio'|'File'|'JSON'|'Boolean'|'Asset'|'Any'

const outputKinds:Readonly<Record<string,WorkflowOutputKind>>={
  'material.image@1':'Image',
  'material.video@1':'Video',
  'text@1':'Text',
  'material.audio@1':'Audio',
  'material.file@1':'File',
  'material.model3d@1':'File',
  'json@1':'JSON',
  'boolean@1':'Boolean',
  'asset-version@1':'Asset',
  'any@1':'Any',
}

export function workflowOutputKind(type?:string):WorkflowOutputKind|undefined{
  return type&&Object.hasOwn(outputKinds,type)?outputKinds[type]:undefined
}

export function WorkflowOutputNode({name,index,kind,status,selected,children,actions,showPort=true,heading,hideHeading,className}: {
  name?:string;index?:number;kind?:WorkflowOutputKind;status?:ReactNode;selected?:boolean;children?:ReactNode;actions?:ReactNode;showPort?:boolean
  heading?:string;hideHeading?:boolean;className?:string
}){
  const title=heading??(index===undefined?'Output':`Output ${index+1}`)
  return <article className={className?`workflow-output-node ${className}`:'workflow-output-node'} data-selected={selected||undefined} aria-label={name?`${title} · ${name}`:title}>
    {showPort&&<span className="workflow-output-port" aria-hidden="true"/>}
    <header className="workflow-output-heading">
      <span className="workflow-node-icon"><ArrowLeftToLine size={16} aria-hidden="true"/></span>
      <h4 className={hideHeading?'sr-only':undefined} title={hideHeading?undefined:heading}>{title}</h4>
      {kind&&<span className="workflow-output-kind">{kind}</span>}
      {status}
    </header>
    {name&&<strong className="workflow-output-name" title={name}>{name}</strong>}
    {children}
    {actions&&<div className="workflow-output-actions">{actions}</div>}
  </article>
}

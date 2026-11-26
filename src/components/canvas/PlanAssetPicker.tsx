import {Select} from '@/components/ui/select'
import {SearchField} from '@/components/ui/search-field'
import {Disclosure} from '@/components/ui/disclosure'
import {WorkflowPicker} from '@/server-mode/ProductionPlansWorkspace'
import type {WorkflowRef} from '@/production/domain'
import {useState} from 'react'
import {Button} from '@/components/ui/button'
import {useWorkflowRead} from '@/server-mode/workflow-read'

export function PlanAssetPicker({projectId,onChoose,disabled}:{projectId:string;onChoose:(assetId:string,versionId:string)=>void;disabled:boolean}){
  const [asset,setAsset]=useState(''),[version,setVersion]=useState(''),[query,setQuery]=useState('')
  const path=`/api/v1/projects/${encodeURIComponent(projectId)}/assets` as const
  const list=useWorkflowRead<{assets:{id:string;name:string}[]}>(`${path}?paged=true&q=${encodeURIComponent(query)}`)
  const versions=useWorkflowRead<{versions:{id:string;versionNumber:number}[]}>(asset?`${path}/${encodeURIComponent(asset)}/versions`:null)
  return <fieldset disabled={disabled}><legend>关联已有资产版本</legend>
    <SearchField label="查找资产" placeholder="查找项目资产" value={query} onChange={e=>setQuery(e.target.value)}/>
    <Select label="选择资产" placeholder="选择资产" value={asset} onValueChange={id=>{setAsset(id);setVersion('')}}
      disabled={disabled||!list.data?.assets.length} options={list.data?.assets.map(a=>({value:a.id,label:a.name}))??[]}/>
    <Select label="固定版本" placeholder="选择版本" value={version} onValueChange={setVersion}
      disabled={disabled||!versions.data?.versions.length} options={versions.data?.versions.map(v=>({value:v.id,label:'v'+v.versionNumber}))??[]}/>
    <Button disabled={!asset||!version} onClick={()=>onChoose(asset,version)}>设为主要成果</Button>
    {(list.error||versions.error)&&<p role="alert">{list.error||versions.error}</p>}
  </fieldset>
}

export function PlanWorkflowPicker({projectId,reference,onChange}:{projectId:string;reference:WorkflowRef|null;onChange:(v:WorkflowRef|null)=>void}){
  const root=`/api/v1/projects/${encodeURIComponent(projectId)}` as const
  const catalog=useWorkflowRead<{items:{id:string;name:string;revision:number}[]}>(`${root}/workflows/catalog`)
  return <Disclosure title={reference?`执行流程 · v${reference.revision}`:'执行流程'}>
    <WorkflowPicker root={root} reference={reference} candidates={catalog.data?.items??[]} onChange={onChange}/>
    {catalog.error&&<p role="alert">{catalog.error}</p>}</Disclosure>
}

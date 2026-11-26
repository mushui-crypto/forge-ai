import {useState} from 'react'
import {Button} from '@/components/ui/button'
import {useWorkflowRead} from '@/server-mode/workflow-read'

export function PlanAssetPicker({projectId,onChoose,disabled}:{projectId:string;onChoose:(assetId:string,versionId:string)=>void;disabled:boolean}){
  const [asset,setAsset]=useState(''),[version,setVersion]=useState(''),[query,setQuery]=useState('')
  const path=`/api/v1/projects/${encodeURIComponent(projectId)}/assets` as const
  const list=useWorkflowRead<{assets:{id:string;name:string}[]}>(`${path}?paged=true&q=${encodeURIComponent(query)}`)
  const versions=useWorkflowRead<{versions:{id:string;versionNumber:number}[]}>(asset?`${path}/${encodeURIComponent(asset)}/versions`:null)
  return <fieldset disabled={disabled}><legend>关联已有资产版本</legend>
    <label>查找资产<input value={query} onChange={e=>setQuery(e.target.value)}/></label>
    <select aria-label="选择资产" value={asset} onChange={e=>{setAsset(e.target.value);setVersion('')}}><option value="">选择资产</option>{list.data?.assets.map(a=><option value={a.id} key={a.id}>{a.name}</option>)}</select>
    <select aria-label="固定版本" value={version} onChange={e=>setVersion(e.target.value)}><option value="">选择版本</option>{versions.data?.versions.map(v=><option key={v.id} value={v.id}>v{v.versionNumber}</option>)}</select>
    <Button disabled={!asset||!version} onClick={()=>onChoose(asset,version)}>设为主要成果</Button>
    {(list.error||versions.error)&&<p role="alert">{list.error||versions.error}</p>}
  </fieldset>
}

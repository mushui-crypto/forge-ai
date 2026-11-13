import { useEffect, useState } from 'react'
import { apiClient, ApiClientError } from '@/api/client'
import { Button } from '@/components/ui/button'
import type { WorkflowBindingProjection } from '@/infrastructure/repository/workflow-binding'

type Definition = {kind:string;id:string;name:string;revision:number;nodes?:{id:string;type:string}[]}
export function CanvasBindings({projectId,canvasId,revision,objects,canEdit,onSaved}:{projectId:string;canvasId:string;revision:number;objects:{id:string}[];canEdit:boolean;onSaved:()=>Promise<void>}) {
 const [bindings,setBindings]=useState<WorkflowBindingProjection[]>([]),[definitions,setDefinitions]=useState<Definition[]>([])
 const [objectId,setObjectId]=useState(''),[definitionId,setDefinitionId]=useState(''),[nodeId,setNodeId]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 const root=`/api/v1/projects/${encodeURIComponent(projectId)}` as const
 const endpoint=`${root}/canvases/${encodeURIComponent(canvasId)}/workflow-bindings` as const
 useEffect(()=>{
  const controller=new AbortController();let active=true
  setBindings([]);setDefinitions([]);setError('')
  void Promise.all([apiClient.get<{bindings:WorkflowBindingProjection[]}>(endpoint,controller.signal),canEdit?apiClient.get<{definitions:Definition[]}>(`${root}/workflows/definitions`,controller.signal):Promise.resolve({definitions:[]})]).then(([a,b])=>{if(active){setBindings(a.bindings);setDefinitions(b.definitions.filter(d=>d.kind==='detail'))}}).catch(reason=>{if(active)setError(reason instanceof ApiClientError&&reason.status===403?'无权读取绑定':reason instanceof ApiClientError&&reason.status===404?'画布不存在或当前账号不可访问':'读取绑定失败，请刷新重试。')})
  return()=>{active=false;controller.abort()}
 },[endpoint,root,revision,canEdit])
 const definition=definitions.find(d=>d.id===definitionId)
 async function save(removeId?:string){
  setBusy(true);setError('')
  try {
   if(removeId)await apiClient.delete(`${endpoint}/${encodeURIComponent(removeId)}`,{expectedRevision:revision})
   else if(definition)await apiClient.post(`${endpoint}/${encodeURIComponent(objectId)}`,{expectedRevision:revision,workflowDefinitionId:definition.id,definitionRevision:definition.revision,nodeId})
   await onSaved()
  }catch(reason){setError(reason instanceof Error?reason.message:'绑定保存失败。')}finally{setBusy(false)}
 }
 return <section className="server-canvas-bindings" aria-label="Workflow 绑定"><h3>Workflow 绑定</h3>{error&&<p role="alert">{error}</p>}{bindings.map(binding=><div key={binding.objectId}><p>{binding.objectId} · {binding.nodeId} · v{binding.definitionRevision} · {binding.status==='valid'?'有效':binding.status==='node_removed'?'固定版本中节点缺失':'固定版本不可用'}</p>{binding.updateAvailable&&<p role="status">update_available · v{binding.latestDefinitionRevision} 可用，当前绑定保持不变</p>}{canEdit&&<Button className="ui-button" disabled={busy} onClick={()=>void save(binding.objectId)}>解除绑定</Button>}</div>)}{canEdit&&<form onSubmit={event=>{event.preventDefault();void save()}}><label>画布对象<select aria-label="绑定画布对象" value={objectId} onChange={event=>setObjectId(event.target.value)}><option value="">选择对象</option>{objects.filter(o=>!bindings.some(b=>b.objectId===o.id)).map(o=><option key={o.id} value={o.id}>{o.id}</option>)}</select></label><label>Definition<select aria-label="绑定 Definition" value={definitionId} onChange={event=>{setDefinitionId(event.target.value);setNodeId('')}}><option value="">选择 Definition</option>{definitions.map(d=><option key={d.id} value={d.id}>{d.name} · v{d.revision}</option>)}</select></label><label>节点<select aria-label="绑定节点" value={nodeId} onChange={event=>setNodeId(event.target.value)}><option value="">选择节点</option>{definition?.nodes?.map(n=><option key={n.id} value={n.id}>{n.id}</option>)}</select></label><Button className="ui-button" disabled={busy||!objectId||!definition||!nodeId}>绑定节点</Button></form>}</section>
}

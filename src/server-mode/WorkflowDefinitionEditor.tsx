import {useState} from 'react'
import {ApiClientError,apiClient} from '@/api/client'
import {Button} from '@/components/ui/button'
import type {WorkflowDefinitionV2,WorkflowEdgeV2} from '@/infrastructure/repository/domain'
import type {NodeManifest} from '@/infrastructure/repository/workflow-node-registry'
import {useWorkflowRead,workflowReadError} from './workflow-read'

const manifestKey=(type:string,schema:number,registry:string)=>`${type} · ${schema} · ${registry}`
type Node=WorkflowDefinitionV2['nodes'][number]
const nodeKey=(node:Node)=>manifestKey(node.type,node.nodeSchemaVersion,node.registryVersion)
const keyFor=(item:NodeManifest)=>manifestKey(item.typeId,item.nodeSchemaVersion,item.registryVersion)

export function WorkflowDefinitionEditor({root,definition,onSaved,onCancel}:{
  root:`/api/v1/${string}`;definition?:WorkflowDefinitionV2
  onSaved:(value:WorkflowDefinitionV2)=>void;onCancel:()=>void
}){
  const manifests=useWorkflowRead<{manifests:NodeManifest[]}>(`${root}/node-manifests`)
  const [name,setName]=useState(definition?.name??'')
  const [nodes,setNodes]=useState<readonly Node[]>(definition?.nodes??[])
  const [edges,setEdges]=useState<WorkflowDefinitionV2['edges']>(definition?.edges??[])
  const [choice,setChoice]=useState('')
  const [from,setFrom]=useState('')
  const [to,setTo]=useState('')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [conflict,setConflict]=useState(false)
  const registry=manifests.data?.manifests??[]
  const manifest=registry.find(item=>keyFor(item)===choice)
  const compatible=nodes.every(node=>registry.some(item=>keyFor(item)===nodeKey(node)))
  const changed=!definition||name.trim()!==definition.name||nodes!==definition.nodes||edges!==definition.edges
  const ports=(direction:'inputs'|'outputs')=>nodes.flatMap((node,index)=>node[direction].map(port=>({
    id:JSON.stringify([node.id,port.id]),node,port,label:`${index+1}. ${node.type} · ${port.name} (${port.dataType})`,
  })))
  const sources=ports('outputs')
  const source=sources.find(item=>item.id===from)
  const targets=ports('inputs').filter(({node,port})=>source&&node.id!==source.node.id&&
    port.dataType===source.port.dataType&&port.dataType!=='any@1'&&
    (port.multiple||!edges.some(edge=>edge.relationType==='data'&&edge.to.nodeId===node.id&&edge.to.portId===port.id)))
  const target=targets.find(item=>item.id===to)

  function addNode(){
    if(!manifest)return
    const parameters:Record<string,string|number|boolean>={}
    for(const [key,rule] of Object.entries(manifest.configSchema.properties)){
      if(rule.required)parameters[key]=rule.type==='boolean'?false:rule.type==='number'?0:''
    }
    setNodes([...nodes,{
      id:crypto.randomUUID(),type:manifest.typeId,nodeSchemaVersion:manifest.nodeSchemaVersion,
      registryVersion:manifest.registryVersion,inputs:manifest.inputs,outputs:manifest.outputs,parameters,
    }])
  }

  function connect(){
    if(!source||!target)return
    const edge:WorkflowEdgeV2={id:crypto.randomUUID(),relationType:'data',
      from:{nodeId:source.node.id,portId:source.port.id},to:{nodeId:target.node.id,portId:target.port.id}}
    if(edges.some(item=>item.relationType==='data'&&item.from.nodeId===edge.from.nodeId&&
      item.from.portId===edge.from.portId&&item.to.nodeId===edge.to.nodeId&&item.to.portId===edge.to.portId))return
    setEdges([...edges,edge])
    setTo('')
  }

  async function save(){
    if(busy||conflict||!compatible||!name.trim()||!nodes.length||!changed)return
    setBusy(true)
    setError('')
    try{
      const input={schemaVersion:2,name:name.trim(),nodes,edges}
      const path=`${root}/definitions` as const
      const result=definition
        ?await apiClient.patch<WorkflowDefinitionV2>(`${path}/${encodeURIComponent(definition.id)}`,{...input,expectedRevision:definition.revision})
        :await apiClient.post<WorkflowDefinitionV2>(path,input)
      onSaved(result)
    }catch(cause){
      if(cause instanceof ApiClientError&&cause.status===409){
        setConflict(true)
        setError('服务器已有更新。当前草稿仍保留。关闭编辑后重新读取最新版本。')
      }else setError(workflowReadError(cause))
    }finally{setBusy(false)}
  }

  return <section className="d02-section" aria-label="Definition 编辑器">
    <h3>{definition?`编辑 Definition v${definition.revision}`:'新建 Workflow'}</h3>
    {error&&<p role="alert" className="server-error">{error}</p>}
    {manifests.loading&&<p role="status">正在读取节点目录…</p>}
    {manifests.error&&<p role="alert">{manifests.error} <Button variant="outline" onClick={manifests.retry}>重试</Button></p>}
    <fieldset disabled={busy} className="d02-editor">
      <label>Workflow 名称<input value={name} maxLength={160} onChange={event=>setName(event.target.value)}/></label>
      <div className="d02-actions">
        <label>节点类型<select value={choice} onChange={event=>setChoice(event.target.value)}><option value="">选择节点类型</option>
          {registry.filter(item=>item.typeId!=='output.canvas@1'&&item.configSchema.properties.canvasId===undefined&&item.registryVersion!=='forge-workflow-d2-tokenbox-reference-v1').map(item=>
            <option key={keyFor(item)} value={keyFor(item)}>{item.title} · {item.registryVersion}{!item.executable?' · 不可执行':''}</option>)}
        </select></label>
        <Button variant="outline" disabled={!manifest} onClick={addNode}>添加节点</Button>
      </div>
      {nodes.map((node,index)=>{
        const config=registry.find(item=>keyFor(item)===nodeKey(node))
        const parameters=node.parameters as Record<string,string|number|boolean>
        function setParam(key:string,value:string|number|boolean|undefined){
          const next={...parameters}
          if(value===undefined)delete next[key]
          else next[key]=value
          setNodes(current=>current.map(item=>item.id===node.id?{...item,parameters:next}:item))
        }
        return <section className="d02-node" key={node.id} aria-label={`节点 ${index+1}`}>
          <div className="d02-heading"><strong>{index+1}. {config?.title??node.type}{config?.executable?'':' · 不可执行'}</strong>
            <Button size="sm" variant="outline" aria-label={`删除节点 ${index+1}`} onClick={()=>{
              setNodes(nodes.filter(item=>item.id!==node.id))
              setEdges(edges.filter(edge=>edge.from.nodeId!==node.id&&edge.to.nodeId!==node.id))
            }}>删除节点</Button></div>
          {Object.entries(config?.configSchema.properties??{}).map(([key,rule])=><label key={key}>{key}{rule.required?' *':''}
            {rule.type==='boolean'?<select value={typeof parameters[key]==='boolean'?String(parameters[key]):''} onChange={event=>setParam(key,event.target.value?event.target.value==='true':undefined)}>
              {!rule.required&&<option value="">未设置</option>}<option value="true">是</option><option value="false">否</option></select>:
              <input type={rule.type==='number'?'number':'text'} step="any" value={String(parameters[key]??'')} onChange={event=>
                setParam(key,event.target.value===''&&!rule.required?undefined:rule.type==='number'?event.target.valueAsNumber:event.target.value)}/>}
          </label>)}
        </section>
      })}
      <h4>连线</h4>
      <div className="d02-actions">
        <label>输出端口<select value={from} onChange={event=>{setFrom(event.target.value);setTo('')}}>
          <option value="">选择输出</option>{sources.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}
        </select></label>
        <label>输入端口<select value={to} onChange={event=>setTo(event.target.value)}>
          <option value="">选择兼容输入</option>{targets.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}
        </select></label>
        <Button variant="outline" disabled={!source||!target} onClick={connect}>连接</Button>
      </div>
      <ul className="d02-rows">{edges.map(edge=><li key={edge.id}><span>
        {nodes.findIndex(node=>node.id===edge.from.nodeId)+1}{edge.from.portId&&` · ${edge.from.portId}`} → {nodes.findIndex(node=>node.id===edge.to.nodeId)+1}{edge.to.portId&&` · ${edge.to.portId}`}
      </span><Button size="sm" variant="outline" onClick={()=>setEdges(edges.filter(item=>item.id!==edge.id))}>断开</Button></li>)}</ul>
      <div className="d02-actions"><Button disabled={!changed||conflict||!compatible||!name.trim()||!nodes.length} onClick={()=>void save()}>保存 Definition</Button>
        <Button variant="ghost" onClick={onCancel}>关闭编辑</Button></div>
    </fieldset>
  </section>
}

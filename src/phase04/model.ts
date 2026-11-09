/** @deprecated Legacy Workflow mock model; retained for the existing editor during staged integration. */
export type NodeType = 'Input'|'Project Context'|'AI Generation'|'Image Processing'|'Asset Validation'|'Human Review'|'Asset Output'
export type NodeStatus = 'Queued'|'Running'|'Waiting for Review'|'Completed'|'Failed'|'Cancelled'
export type RunStatus = NodeStatus|'Paused'|'Needs Revision'
export type Node = {id:string; type:NodeType; name:string; x:number; y:number; parameters:Record<string,string>; inputs:string[]; outputs:string[]}
export type Edge = {id:string; from:string; to:string}
export type Definition = {id:string; name:string; description:string; version:number; nodes:Node[]; edges:Edge[]; createdAt:string; updatedAt:string}
export type NodeRun = {id?:string; nodeId:string; status:NodeStatus; inputs:string[]; outputs:string[]; error?:string; attempts:number}
export type ReviewRecord = {id:string; workflowRunId:string; nodeRunId:string; status:'approved'|'revision'; comments:string; reviewedAt:string}
export type Run = {id:string; workflowDefinitionId:string; workflowVersion:number; definition:Definition; status:RunStatus; nodeRuns:NodeRun[]; inputs:string[]; outputs:string[]; logs:{at:string; message:string}[]; startedAt:string; completedAt?:string; outputAssetId?:string; overrides?:Record<string,string>; reviews?:ReviewRecord[]; review?:{status:'approved'|'revision';comment:string;reviewedAt:string}}
export type AgentTask = {id:string; prompt:string; projectId:string; plan:string[]; status:'planning'|'ready'|'rejected'|'running'|'completed'|'failed'|'cancelled'; stage:number; workflowDefinitionId?:string; workflowRunId?:string; relatedAssets:string[]; tools:string[]}
export type Store = {definitions:Definition[]; currentDefinitionId:string; runs:Run[]; currentRunId:string; tasks:AgentTask[]; currentTaskId:string}
export const nodeTypes:NodeType[]=['Input','Project Context','AI Generation','Image Processing','Asset Validation','Human Review','Asset Output']
export const templateNames=['Character Concept Design','Character Multi-view Generation','Sprite Sheet Production','Game Prop Generation','Environment Concept Design','Image to 3D']
export const templateCategories=['角色','角色','生产','道具','环境','3D']
export const uid=(prefix:string)=>`${prefix}-${crypto.randomUUID().slice(0,8)}`
const now=()=>new Date().toISOString()
const labels=['Character Brief','Project Context','Character Concept Generation','Style Validation','Human Review','Asset Specification','Asset Output']
const targets:Record<string,[string,string,string]>={'Character Multi-view Generation':['Character Reference','Multi-view Generation','角色多视图'],'Sprite Sheet Production':['Animation Brief','Sprite Sheet Production','角色动作序列'],'Game Prop Generation':['Prop Brief','Prop Concept Generation','游戏道具'],'Environment Concept Design':['Environment Brief','Environment Concept Generation','环境概念'],'Image to 3D':['Image Reference','3D Concept Generation','图像转 3D']}
const sequence:NodeType[]=['Input','Project Context','AI Generation','Asset Validation','Human Review','Asset Validation','Asset Output']
export function createDefinition(name=templateNames[0]):Definition {
 const names=[...labels];const target=targets[name];if(target){names[0]=target[0];names[2]=target[1]}
 const nodes=sequence.map((type,i)=>({id:uid('node'),type,name:names[i],x:40+(i%4)*230,y:65+Math.floor(i/4)*210,parameters:{detail:i===0?(target?.[2]||'暗影剑士'):i===1?'SoulPact · Stylized Dark Fantasy':i===2?`4 个${target?.[2]||'角色概念'}候选`:i===5?'1024 × 1024 · PNG':''},inputs:['input'],outputs:['output']}))
 return {id:uid('workflow'),name,description:'从角色设定到人工审核和资产输出',version:1,nodes,edges:nodes.slice(1).map((n,i)=>({id:uid('edge'),from:nodes[i].id,to:n.id})),createdAt:now(),updatedAt:now()}
}
export function initialStore():Store {const d=createDefinition();return {definitions:[d],currentDefinitionId:d.id,runs:[],currentRunId:'',tasks:[],currentTaskId:''}}
export function orderedNodes(d:Definition):Node[]|null {
 const ids=new Set(d.nodes.map(n=>n.id));if(!d.nodes.length||ids.size!==d.nodes.length||d.edges.some(e=>!ids.has(e.from)||!ids.has(e.to)||e.from===e.to))return null
 const todo=[...d.nodes];const done:string[]=[];const ordered:Node[]=[]
 while(todo.length){const index=todo.findIndex(n=>d.edges.filter(e=>e.to===n.id).every(e=>done.includes(e.from)));if(index<0)return null;const [n]=todo.splice(index,1);ordered.push(n);done.push(n.id)}return ordered
}
export function createRun(d:Definition):Run|null {
 const sorted=orderedNodes(d);if(!sorted)return null
 const copy=structuredClone(d);return {id:uid('run'),workflowDefinitionId:d.id,workflowVersion:d.version,definition:copy,status:'Running',nodeRuns:sorted.map(n=>({id:uid('node-run'),nodeId:n.id,status:'Queued',inputs:[],outputs:[],attempts:0})),inputs:[`${d.nodes.find(n=>n.type==='Input')?.parameters.detail||'创作任务'} · SoulPact`],outputs:[],logs:[{at:now(),message:`启动 ${d.name} · v${d.version}`}],startedAt:now()}
}
function append(run:Run,message:string):Run{return {...run,logs:[...run.logs,{at:now(),message}]}}
export function tick(run:Run):Run {
 if(run.status!=='Running')return run
 const active=run.nodeRuns.find(n=>n.status==='Running')
 if(active){const node=run.definition.nodes.find(n=>n.id===active.nodeId)!;if(node.parameters.detail.includes('[fail]')&&active.attempts===1){return append({...run,status:'Failed',nodeRuns:run.nodeRuns.map(n=>n.nodeId===node.id?{...n,status:'Failed',error:'模拟节点失败；可重试'}:n)},`${node.name} · Failed：模拟节点失败`)}if(node.type==='Human Review'){return append({...run,status:'Waiting for Review',nodeRuns:run.nodeRuns.map(n=>n.nodeId===node.id?{...n,status:'Waiting for Review'}:n)},`${node.name} · 等待人工审核`)}
  const subject=run.definition.nodes.find(n=>n.type==='Input')?.parameters.detail||'创作任务'
  const output=node.type==='AI Generation'?`${subject} · 候选 · Mock${run.overrides?.generation?' · '+run.overrides.generation:''}`:node.type==='Asset Output'?`${subject} · 演示资产`:`${node.name} · 完成`
  return append({...run,nodeRuns:run.nodeRuns.map(n=>n.nodeId===node.id?{...n,status:'Completed',outputs:[output]}:n)},`${node.name} · Completed`)
 }
 const next=run.nodeRuns.find(n=>n.status==='Queued')
 if(!next){const out=run.nodeRuns.flatMap(n=>n.outputs);return append({...run,status:'Completed',outputs:out,completedAt:now(),outputAssetId:run.nodeRuns.some(n=>run.definition.nodes.find(d=>d.id===n.nodeId)?.type==='Asset Output'&&n.status==='Completed')?`phase04-${run.id}`:undefined},'工作流完成 · 输出已加入资产库')}
 const predecessors=run.definition.edges.filter(e=>e.to===next.nodeId).map(e=>run.nodeRuns.find(n=>n.nodeId===e.from))
 if(predecessors.some(n=>!n||n.status!=='Completed'))return append({...run,status:'Failed',nodeRuns:run.nodeRuns.map(n=>n.nodeId===next.nodeId?{...n,status:'Failed',error:'依赖节点未完成'}:n)},'依赖节点未完成')
 const node=run.definition.nodes.find(n=>n.id===next.nodeId)!
 return append({...run,nodeRuns:run.nodeRuns.map(n=>n.nodeId===next.nodeId?{...n,status:'Running',attempts:n.attempts+1,inputs:predecessors.length?predecessors.flatMap(p=>p?.outputs||[]):run.inputs}:n)},`${node.name} · Running`)
}
export function reviewRun(run:Run,approve:boolean,comment:string):Run {
 if(run.status!=='Waiting for Review'&&run.status!=='Needs Revision')return run
 const review={status:approve?'approved' as const:'revision' as const,comment,reviewedAt:now()}
 const node=run.nodeRuns.find(n=>n.status==='Waiting for Review');const record:ReviewRecord={id:uid('review'),workflowRunId:run.id,nodeRunId:node?.id||node?.nodeId||'',status:review.status,comments:comment,reviewedAt:review.reviewedAt};const reviews=[...(run.reviews||[]),record]
 if(!approve)return append({...run,status:'Needs Revision',review,reviews},`审核退回：${comment||'需要修改'}`)
 return append({...run,status:'Running',review,reviews,nodeRuns:run.nodeRuns.map(n=>n.status==='Waiting for Review'?{...n,status:'Completed',outputs:['审核通过 · 候选 A']}:n)},'审核通过，继续执行')
}
export function regenerate(run:Run,detail=""):Run {
 const gen=run.nodeRuns.findIndex(n=>run.definition.nodes.find(d=>d.id===n.nodeId)?.type==='AI Generation');if(gen<0)return run
 return append({...run,status:'Running',review:undefined,overrides:detail?{generation:detail}:run.overrides,nodeRuns:run.nodeRuns.map((n,i)=>i>=gen?{...n,status:'Queued',inputs:[],outputs:[],error:undefined}:n)},detail?`修改参数后重新生成：${detail}`:'重新生成候选')
}
export function retryNode(run:Run,id:string):Run {
 const index=run.nodeRuns.findIndex(n=>n.nodeId===id);if(index<0||!['Failed','Cancelled','Needs Revision'].includes(run.status))return run
 return append({...run,status:'Running',completedAt:undefined,review:undefined,outputs:[],outputAssetId:undefined,nodeRuns:run.nodeRuns.map((n,i)=>i>=index?{...n,status:'Queued',inputs:[],outputs:[],error:undefined}:n)},`从 ${run.definition.nodes.find(n=>n.id===id)?.name} 重试`)
}
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)
const strings=(v:unknown):v is string[]=>Array.isArray(v)&&v.every(x=>typeof x==='string')
function validDefinition(v:unknown):v is Definition {
 if(!object(v)||typeof v.id!=='string'||typeof v.name!=='string'||typeof v.version!=='number'||!Array.isArray(v.nodes)||!Array.isArray(v.edges))return false
 return v.nodes.every(n=>object(n)&&typeof n.id==='string'&&nodeTypes.includes(n.type as NodeType)&&typeof n.name==='string'&&typeof n.x==='number'&&Number.isFinite(n.x)&&typeof n.y==='number'&&Number.isFinite(n.y)&&object(n.parameters)&&typeof n.parameters.detail==='string'&&Object.values(n.parameters).every(x=>typeof x==='string')&&strings(n.inputs)&&strings(n.outputs))&&v.edges.every(e=>object(e)&&typeof e.id==='string'&&typeof e.from==='string'&&typeof e.to==='string')
}
export function validStore(value:unknown):value is Store {
 if(!object(value)||!Array.isArray(value.definitions)||!value.definitions.length||!value.definitions.every(validDefinition)||!Array.isArray(value.runs)||!Array.isArray(value.tasks)||typeof value.currentDefinitionId!=='string'||typeof value.currentRunId!=='string'||typeof value.currentTaskId!=='string')return false
 if(!value.definitions.some(d=>d.id===value.currentDefinitionId))return false
 return value.runs.every(r=>object(r)&&typeof r.id==='string'&&typeof r.workflowDefinitionId==='string'&&typeof r.workflowVersion==='number'&&validDefinition(r.definition)&&typeof r.status==='string'&&typeof r.startedAt==='string'&&strings(r.inputs)&&strings(r.outputs)&&Array.isArray(r.nodeRuns)&&r.nodeRuns.every(n=>object(n)&&typeof n.nodeId==='string'&&(r.definition as Definition).nodes.some(d=>d.id===n.nodeId)&&typeof n.status==='string'&&typeof n.attempts==='number'&&strings(n.inputs)&&strings(n.outputs))&&Array.isArray(r.logs)&&r.logs.every(l=>object(l)&&typeof l.at==='string'&&typeof l.message==='string'))&&value.tasks.every(t=>object(t)&&typeof t.id==='string'&&typeof t.prompt==='string'&&typeof t.projectId==='string'&&typeof t.status==='string'&&typeof t.stage==='number'&&strings(t.plan)&&strings(t.tools)&&strings(t.relatedAssets))
}

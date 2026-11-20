import { isWorkflowImageSize } from './workflow-image-sizes.ts'
import type { WorkflowDefinitionV2, WorkflowOutputDeclaration, WorkflowPort } from './domain.ts'
import { contractError, fail, ok, type Result } from '../result/result.ts'
import { freeze, workflowNodeRegistry, type NodeRegistry } from './workflow-node-registry.ts'

export type GraphIssue = {errorCode:string;nodeId?:string;edgeId?:string;fieldPath:string;message:string;severity:'error'|'warning'}
export type NormalizedWorkflowGraph = {sourceSchemaVersion:1|2;definition:WorkflowDefinitionV2}
export type GraphValidation = {structurallyValid:boolean;displayable:boolean;executable:boolean;readOnly:boolean;issues:GraphIssue[]}
const record = (v:unknown):v is Record<string,unknown> => !!v && typeof v==='object' && !Array.isArray(v)
const id = (v:unknown):v is string => typeof v==='string' && v.trim().length>0
const integer = (v:unknown):boolean => typeof v==='number' && Number.isSafeInteger(v) && v>0
const types = new Set(['text@1','json@1','material.image@1','material.video@1','material.audio@1','material.model3d@1','asset-version@1','boolean@1','any@1'])
export const WORKFLOW_OUTPUT_NAME_MAX_LENGTH=120
function port(v:unknown):boolean { return record(v) && id(v.id) && typeof v.name==='string' && ['input','output'].includes(String(v.direction)) && types.has(String(v.dataType)) && typeof v.required==='boolean' && (v.multiple===undefined || typeof v.multiple==='boolean') }
function inputSettings(v:unknown):boolean {
  if(!record(v)||Object.keys(v).some(key=>key!=='text'&&key!=='image'))return false
  if('text' in v&&typeof v.text!=='string')return false
  if(!('image' in v))return true
  return record(v.image)&&typeof v.image.assetId==='string'&&typeof v.image.versionId==='string'&&Object.keys(v.image).length===2
}
function outputDeclarations(raw:unknown,nodes:WorkflowDefinitionV2['nodes']):WorkflowOutputDeclaration[]|null {
  if(!Array.isArray(raw))return null
  const ports=new Map(nodes.map(node=>[node.id,new Set(node.outputs.filter(port=>port.direction==='output').map(port=>port.id))]))
  const used=new Set<string>(),outputs:WorkflowOutputDeclaration[]=[]
  for(const item of raw){
    if(!record(item)||Object.keys(item).length!==3||!id(item.nodeId)||!id(item.portId)||!id(item.name))return null
    const {nodeId,portId}=item,name=item.name.trim(),key=JSON.stringify([nodeId,portId])
    if(name.length>WORKFLOW_OUTPUT_NAME_MAX_LENGTH||!ports.get(nodeId)?.has(portId)||used.has(key))return null
    used.add(key)
    outputs.push({nodeId,portId,name})
  }
  return outputs
}
// Reject non-JSON, excessive nesting, credentials, executable/data URL payloads before copying or logging.
function safeJson(v:unknown,depth=0):boolean {
  if(depth>64) return false
  if(v===null || typeof v==='boolean') return true
  if(typeof v==='number') return Number.isFinite(v)
  if(typeof v==='string') return !/^(data:|blob:|javascript:)|\bBearer\s+|\bsk-[a-zA-Z0-9]{8,}/i.test(v)
  if(Array.isArray(v)) return v.every(x=>safeJson(x,depth+1))
  if(!record(v) || Object.getPrototypeOf(v)!==Object.prototype) return false
  return Object.entries(v).every(([k,x])=>!/(apikey|accesstoken|authorization|providersecret|password|credential|secretkey|privatekey)/i.test(k.replace(/[^a-z]/gi,'')) && !['__proto__','constructor','prototype'].includes(k) && safeJson(x,depth+1))
}
export function readWorkflowDefinition(raw:unknown,registry:NodeRegistry=workflowNodeRegistry):Result<NormalizedWorkflowGraph> {
  if(!record(raw)) return fail(contractError('VALIDATION_ERROR','Invalid workflow definition.',false))
  const version=raw.schemaVersion===undefined?1:raw.schemaVersion
  if(version!==1 && version!==2) return fail(contractError('UNSUPPORTED_SCHEMA','Unsupported workflow schema version.',false))
  if(!safeJson(raw) || !id(raw.id) || !id(raw.projectId) || !integer(raw.revision) || typeof raw.name!=='string' || !id(raw.createdAt) || !Array.isArray(raw.nodes) || !Array.isArray(raw.edges)) return fail(contractError('VALIDATION_ERROR','Invalid or unsafe workflow definition.',false))
  if(version===1&&'workflowOutputs' in raw)return fail(contractError('UNSUPPORTED_SCHEMA','Declared outputs require schemaVersion 2.',false))
  for(const n of raw.nodes) {
    if(!record(n) || !id(n.id) || !id(n.type) || !('parameters' in n)) return fail(contractError('VALIDATION_ERROR','Invalid workflow node.',false))
    if(version===2 && (!integer(n.nodeSchemaVersion) || !id(n.registryVersion) || !Array.isArray(n.inputs) || !n.inputs.every(port) || !Array.isArray(n.outputs) || !n.outputs.every(port))) return fail(contractError('VALIDATION_ERROR','Invalid versioned node ports or manifest.',false))
    if(version===2 && 'inputSettings' in n && !inputSettings(n.inputSettings)) return fail(contractError('VALIDATION_ERROR','Invalid Input editor settings.',false))
    if(version===1 && ['registryVersion','nodeSchemaVersion','inputs','outputs'].some(k=>k in n)) return fail(contractError('UNSUPPORTED_SCHEMA','Versioned node requires schemaVersion 2.',false))
  }
  for(const e of raw.edges) {
    if(!record(e) || !id(e.id)) return fail(contractError('VALIDATION_ERROR','Invalid workflow edge.',false))
    if(version===1 ? !id(e.from)||!id(e.to) : !['data','dependency','reference'].includes(String(e.relationType)) || ![e.from,e.to].every(p=>record(p) && id(p.nodeId) && (p.portId===null || id(p.portId)))) return fail(contractError('VALIDATION_ERROR','Invalid workflow edge endpoints.',false))
  }
  if(version===2){
    const definition=structuredClone(raw) as WorkflowDefinitionV2
    const workflowOutputs='workflowOutputs' in raw?outputDeclarations(raw.workflowOutputs,definition.nodes):undefined
    if(workflowOutputs===null)return fail(contractError('VALIDATION_ERROR','Invalid Workflow output declarations.',false))
    const nodes=definition.nodes.map(node=>{
      if(!/^forge-workflow-d2-(?:stub|tokenbox)-(?:v1|reference-v1|multi-reference-v1)$/.test(node.registryVersion))return node
      const manifest=registry.resolve(node.type,node.nodeSchemaVersion,node.registryVersion)
      if(!manifest?.inputs.some(port=>port.id==='prompt'&&port.multiple))return node
      const optionalReference=node.type==='ai.image.generate@1'&&manifest.inputs.some(port=>port.id==='reference'&&!port.required)
      return {...node,inputs:node.inputs.map(port=>{
        if(port.id==='prompt'&&port.dataType==='text@1')return {...port,multiple:true,...(optionalReference?{required:false}:{})}
        if(optionalReference&&port.id==='reference'&&port.dataType==='material.image@1')
          return {...port,required:false,...(manifest.inputs.some(input=>input.id==='reference'&&input.multiple)?{multiple:true}:{})}
        return port
      })}
    })
    return ok(freeze({sourceSchemaVersion:2,definition:{...definition,nodes,...(workflowOutputs?{workflowOutputs}:{})}}))
  }
  // Explicit catalog mapping only. Legacy type names are never guessed from UI labels.
  const nodes=raw.nodes.map(n=> {
    const candidates=registry.manifests.filter(m=>m.typeId===n.type)
    const m=candidates.length===1?candidates[0]:undefined
    return {...n,nodeSchemaVersion:m?.nodeSchemaVersion??1,registryVersion:m?.registryVersion??'legacy-unresolved',inputs:m?.inputs??[],outputs:m?.outputs??[]}
  })
  return ok(freeze({sourceSchemaVersion:1,definition:structuredClone({...raw,id:raw.id,projectId:raw.projectId,revision:raw.revision,name:raw.name,createdAt:raw.createdAt,schemaVersion:2,nodes,edges:raw.edges.map(e=>({id:e.id,from:{nodeId:e.from,portId:null},to:{nodeId:e.to,portId:null},relationType:'dependency'}))}) as WorkflowDefinitionV2}))
}

export type WorkflowDependencies = {order:string[];roots:string[];upstream:Record<string,string[]>;downstream:Record<string,string[]>}
export function resolveWorkflowDependencies(raw:unknown,registry:NodeRegistry=workflowNodeRegistry):Result<WorkflowDependencies> {
  const parsed=readWorkflowDefinition(raw,registry)
  if(!parsed.ok) return parsed
  const {nodes,edges}=parsed.value.definition
  const ids=nodes.map(n=>n.id).sort(), incoming=new Map(ids.map(n=>[n,new Set<string>()])), outgoing=new Map(ids.map(n=>[n,new Set<string>()]))
  if(new Set(ids).size!==ids.length || new Set(edges.map(e=>e.id)).size!==edges.length) return fail(contractError('DEPENDENCY_INVALID','Duplicate graph identity.',false))
  for(const e of edges) {
    if(!incoming.has(e.to.nodeId)||!outgoing.has(e.from.nodeId)) return fail(contractError('DEPENDENCY_INVALID','Missing dependency endpoint.',false))
    if(e.relationType==='reference') continue
    incoming.get(e.to.nodeId)!.add(e.from.nodeId); outgoing.get(e.from.nodeId)!.add(e.to.nodeId)
  }
  const roots=ids.filter(n=>incoming.get(n)!.size===0), ready=[...roots], order:string[]=[], degree=new Map(ids.map(n=>[n,incoming.get(n)!.size]))
  while(ready.length) {
    const n=ready.shift()!; order.push(n)
    for(const child of outgoing.get(n)!) { const d=degree.get(child)!-1;degree.set(child,d);if(!d) {ready.push(child);ready.sort()} }
  }
  if(order.length!==ids.length) return fail(contractError('DEPENDENCY_INVALID','Execution dependencies contain a cycle.',false))
  const closure=(start:string,map:Map<string,Set<string>>):string[]=>{const seen=new Set<string>(), pending=[...map.get(start)!];while(pending.length){const n=pending.pop()!;if(!seen.has(n)){seen.add(n);pending.push(...map.get(n)!)}}return [...seen].sort()}
  return ok({order,roots,upstream:Object.fromEntries(ids.map(n=>[n,closure(n,incoming)])),downstream:Object.fromEntries(ids.map(n=>[n,closure(n,outgoing)]))})
}

export function validateWorkflowGraph(raw:unknown,registry:NodeRegistry=workflowNodeRegistry):GraphValidation {
  const parsed=readWorkflowDefinition(raw,registry)
  if(!parsed.ok) return {structurallyValid:false,displayable:false,executable:false,readOnly:true,issues:[{errorCode:parsed.error.code,fieldPath:'$',message:parsed.error.message,severity:'error'}]}
  const g=parsed.value.definition, issues:GraphIssue[]=[]
  let structurallyValid=true, executable=true, readOnly=false
  const issue=(errorCode:string,fieldPath:string,nodeId?:string,edgeId?:string,capability=false)=>{issues.push({errorCode,fieldPath,nodeId,edgeId,message:errorCode,severity:capability?'warning':'error'});executable=false;if(capability)readOnly=true;else structurallyValid=false}
  const ids=new Set<string>(), edgeIds=new Set<string>()
  for(const [i,n] of g.nodes.entries()) {
    const path=`nodes[${i}]`
    if(ids.has(n.id)) issue('DUPLICATE_NODE',`${path}.id`,n.id);ids.add(n.id)
    const m=registry.resolve(n.type,n.nodeSchemaVersion,n.registryVersion)
    if(!m) { issue(!registry.manifests.some(m=>m.typeId===n.type)?'UNKNOWN_NODE_TYPE':!registry.manifests.some(m=>m.typeId===n.type && m.registryVersion===n.registryVersion)?'REGISTRY_VERSION_MISMATCH':'NODE_SCHEMA_MISMATCH',path,n.id,undefined,true);continue }
    if(!m.executable || m.availability!=='available') issue('NODE_NOT_EXECUTABLE',path,n.id,undefined,true)
    const equalPorts=(a:readonly WorkflowPort[],b:readonly WorkflowPort[])=>a.length===b.length && a.every((p,j)=>p.id===b[j].id && p.name===b[j].name && p.direction===b[j].direction && p.dataType===b[j].dataType && p.required===b[j].required && !!p.multiple===!!b[j].multiple)
    if(!equalPorts(n.inputs,m.inputs)||!equalPorts(n.outputs,m.outputs))issue('PORT_MANIFEST_MISMATCH',`${path}.inputs/outputs`,n.id)
    if(!record(n.parameters)) {issue('INVALID_CONFIG',`${path}.parameters`,n.id);continue}
    for(const [key,rule] of Object.entries(m.configSchema.properties)) if((rule.required && !(key in n.parameters)) || (key in n.parameters && typeof n.parameters[key]!==rule.type)) issue('INVALID_CONFIG',`${path}.parameters.${key}`,n.id)
    if(n.type==='ai.image.generate@1'&&Object.hasOwn(n.parameters,'size')&&!isWorkflowImageSize(n.parameters.size))
      issue('INVALID_CONFIG',`${path}.parameters.size`,n.id)
    if(Object.keys(n.parameters).some(k=>!Object.hasOwn(m.configSchema.properties,k)))issue('UNKNOWN_CONFIG_FIELD',`${path}.parameters`,n.id)
  }
  const counts=new Map<string,number>()
  for(const [i,e] of g.edges.entries()) {
    const path=`edges[${i}]`
    if(edgeIds.has(e.id))issue('DUPLICATE_EDGE',`${path}.id`,undefined,e.id);edgeIds.add(e.id)
    const from=g.nodes.find(n=>n.id===e.from.nodeId),to=g.nodes.find(n=>n.id===e.to.nodeId)
    if(!from||!to){issue('MISSING_NODE',path,undefined,e.id);continue}
    if(e.relationType==='dependency') {if(e.from.portId!==null||e.to.portId!==null)issue('DEPENDENCY_PORT_FORBIDDEN',path,undefined,e.id);continue}
    const a=[...from.inputs,...from.outputs].find(p=>p.id===e.from.portId),b=[...to.inputs,...to.outputs].find(p=>p.id===e.to.portId)
    if((e.relationType==='data'||e.from.portId!==null)&&!a)issue('MISSING_SOURCE_PORT',`${path}.from`,from.id,e.id)
    if((e.relationType==='data'||e.to.portId!==null)&&!b)issue('MISSING_TARGET_PORT',`${path}.to`,to.id,e.id)
    if((a&&a.direction!=='output')||(b&&b.direction!=='input'))issue('PORT_DIRECTION',path,undefined,e.id)
    if(e.relationType!=='data')continue
    // No wildcard adapters are approved yet: any@1 is never an implicit conversion.
    if(a&&b&&(a.dataType!==b.dataType||a.dataType==='any@1'))issue('PORT_TYPE_MISMATCH',path,undefined,e.id)
    const key=JSON.stringify([e.to.nodeId,e.to.portId]);counts.set(key,(counts.get(key)??0)+1)
    if(b&&!b.multiple&&counts.get(key)!>1)issue('INPUT_CARDINALITY',path,to.id,e.id)
  }
  for(const n of g.nodes) for(const p of n.inputs) if(p.required && !counts.get(JSON.stringify([n.id,p.id]))) issue('REQUIRED_INPUT',`nodes.${n.id}.inputs.${p.id}`,n.id)
  const deps=resolveWorkflowDependencies(g,registry)
  if(!deps.ok)issue('DEPENDENCY_INVALID','edges')
  if(!g.nodes.length)issue('EMPTY_GRAPH','nodes')
  return {structurallyValid,displayable:true,executable:structurallyValid&&executable,readOnly:readOnly||!structurallyValid,issues}
}

// Domain boundary only; storage/API must call this before enabling v2 writers.
export function guardWorkflowWrite(current:unknown,next:unknown,writerSchema:1|2,registry:NodeRegistry=workflowNodeRegistry):Result<NormalizedWorkflowGraph> {
  const before=readWorkflowDefinition(current,registry),after=readWorkflowDefinition(next,registry)
  if(!before.ok)return before
  if(!after.ok)return after
  if(writerSchema<before.value.sourceSchemaVersion || writerSchema<after.value.sourceSchemaVersion || after.value.sourceSchemaVersion<before.value.sourceSchemaVersion) return fail(contractError('READ_ONLY','Writer cannot replace this schema version.',false))
  const a=before.value.definition,b=after.value.definition
  if(a.id!==b.id||a.projectId!==b.projectId) return fail(contractError('PROJECT_MISMATCH','Definition identity must be preserved.',false))
  if(b.revision!==a.revision+1)return fail(contractError('REVISION_CONFLICT','Write must create the next revision.',false))
  const report=validateWorkflowGraph(next,registry)
  if(report.readOnly || !report.structurallyValid)return fail(contractError('READ_ONLY','Definition requires compatible manifests and valid configuration.',false))
  return after
}

/** Version and revision gate suitable for a persistence boundary before domain-specific validation. */
export function guardWorkflowWriterVersion(current:unknown|null,next:unknown,writerSchema:1|2,registry:NodeRegistry=workflowNodeRegistry):Result<NormalizedWorkflowGraph> {
  const after=readWorkflowDefinition(next,registry)
  if(!after.ok)return after
  if(after.value.sourceSchemaVersion>writerSchema)return fail(contractError('READ_ONLY','This writer cannot persist the requested schema version.',false))
  if(current===null) {
    if(after.value.definition.revision!==1)return fail(contractError('REVISION_CONFLICT','A new definition must start at revision 1.',false))
    return after
  }
  const before=readWorkflowDefinition(current,registry)
  if(!before.ok)return before
  if(writerSchema<before.value.sourceSchemaVersion || after.value.sourceSchemaVersion<before.value.sourceSchemaVersion) return fail(contractError('READ_ONLY','Writer cannot replace this schema version.',false))
  const a=before.value.definition,b=after.value.definition
  if(a.id!==b.id||a.projectId!==b.projectId)return fail(contractError('PROJECT_MISMATCH','Definition identity must be preserved.',false))
  if(b.revision!==a.revision+1)return fail(contractError('REVISION_CONFLICT','Write must create the next revision.',false))
  return after
}

/** Authoring can retain unconnected required inputs; execution validation remains strict.
 * This never relaxes manifests, endpoints, type compatibility, cardinality, or DAG checks.
 */
export function validateWorkflowDraft(raw:unknown,registry:NodeRegistry=workflowNodeRegistry):GraphValidation {
  const report=validateWorkflowGraph(raw,registry)
  const errors=report.issues.filter(issue=>issue.severity==='error'&&issue.errorCode!=='REQUIRED_INPUT')
  return {...report,structurallyValid:report.displayable&&errors.length===0,
    readOnly:!report.displayable||errors.length>0||report.issues.some(issue=>['UNKNOWN_NODE_TYPE','REGISTRY_VERSION_MISMATCH','NODE_SCHEMA_MISMATCH'].includes(issue.errorCode))}
}

/** Compare against the fixed previous revision. Execution always uses the strict graph validator. */
export function validateCanvasInputDraft(next:WorkflowDefinitionV2,previous:WorkflowDefinitionV2,registry?:NodeRegistry):GraphValidation {
  const report=validateWorkflowDraft(next,registry)
  if(!report.displayable)return report
  const oldEdges=new Map(previous.edges.map(edge=>[edge.id,edge]))
  const nextEdges=new Map(next.edges.map(edge=>[edge.id,edge]))
  const hasError=report.issues.some(issue=>{
    if(issue.severity!=='error'||issue.errorCode==='REQUIRED_INPUT')return false
    if(issue.errorCode!=='PORT_TYPE_MISMATCH'||!issue.edgeId)return true
    const before=oldEdges.get(issue.edgeId),after=nextEdges.get(issue.edgeId)
    if(!before||!after||before.relationType!=='data'||after.relationType!=='data'||
      before.from.nodeId!==after.from.nodeId||before.to.nodeId!==after.to.nodeId||before.to.portId!==after.to.portId)return true
    const oldSource=previous.nodes.find(node=>node.id===before.from.nodeId)
    const source=next.nodes.find(node=>node.id===after.from.nodeId)
    const oldTarget=previous.nodes.find(node=>node.id===before.to.nodeId)
    const target=next.nodes.find(node=>node.id===after.to.nodeId)
    if(!oldSource||!source||!oldTarget||!target||oldSource.inputs.length||source.inputs.length)return true
    const inputTypes=['asset.text@1','asset.image@1']
    if(!inputTypes.includes(oldSource.type)||!inputTypes.includes(source.type))return true
    const oldData=oldTarget.inputs.find(port=>port.id===before.to.portId)?.dataType
    if(!oldData||oldData!==target.inputs.find(port=>port.id===after.to.portId)?.dataType)return true
    return oldSource.type===source.type?before.from.portId!==after.from.portId:
      oldSource.outputs.length!==1||source.outputs.length!==1||
      oldSource.outputs[0].id!==before.from.portId||source.outputs[0].id!==after.from.portId
  })
  const unknown=report.issues.some(issue=>['UNKNOWN_NODE_TYPE','REGISTRY_VERSION_MISMATCH','NODE_SCHEMA_MISMATCH'].includes(issue.errorCode))
  return {...report,structurallyValid:report.displayable&&!hasError,readOnly:!report.displayable||hasError||unknown}
}

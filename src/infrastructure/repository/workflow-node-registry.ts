import type { DeepReadonly, WorkflowPort } from './domain.ts'
import { contractError, fail, ok, type Result } from '../result/result.ts'

export type ConfigSchema = { id:string; digest:string; properties:Record<string, {type:'string'|'number'|'boolean';required?:boolean}> }
export type NodeManifest = DeepReadonly<{
  typeId:string; nodeSchemaVersion:number; registryVersion:string
  category:'asset'|'ai'|'processing'|'control'|'output'; title:string
  inputs:WorkflowPort[]; outputs:WorkflowPort[]; configSchema:ConfigSchema
  capability:'reference'|'local-mock'|'server-tool'|'provider'
  availability:'available'|'unsupported'|'deprecated'; executable:boolean
  executorId:string|null; adapterVersion:string|null; permissions:string[]
  providerRequirement:{kind:'text'|'image'|'video'|'model3d'}|null
  errorClassification:('validation'|'authorization'|'capability'|'transient'|'definitive'|'outcome_unknown')[]
}>
export type NodeRegistry = { readonly manifests:readonly NodeManifest[]; resolve:(type:string,schema:number,version:string)=>NodeManifest|undefined }
export function freeze<T>(value:T):T {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value) }
  return value
}
export function createNodeRegistry(manifests:readonly NodeManifest[]):Result<NodeRegistry> {
  const keys = new Set<string>()
  for (const m of manifests) {
    const key = JSON.stringify([m.typeId,m.nodeSchemaVersion,m.registryVersion])
    if (keys.has(key) || !m.typeId || !Number.isInteger(m.nodeSchemaVersion) || m.nodeSchemaVersion < 1 || !m.registryVersion || !m.configSchema.id || !/^([a-f0-9]{64})$/.test(m.configSchema.digest) || (m.executable && (m.availability !== 'available' || !m.executorId || !m.adapterVersion))) return fail(contractError('VALIDATION_ERROR','Invalid or duplicate node manifest.',false))
    if (new Set(m.inputs.map(p=>p.id)).size !== m.inputs.length || new Set(m.outputs.map(p=>p.id)).size !== m.outputs.length || m.inputs.some(p=>p.direction !== 'input') || m.outputs.some(p=>p.direction !== 'output')) return fail(contractError('VALIDATION_ERROR','Invalid manifest ports.',false))
    keys.add(key)
  }
  const copy = freeze(structuredClone(manifests))
  return ok(Object.freeze({ manifests:copy, resolve:(type:string,schema:number,version:string)=>copy.find(m=>m.typeId===type && m.nodeSchemaVersion===schema && m.registryVersion===version) }))
}
// Immutable catalog identifier: bump whenever any manifest changes. No executor is registered in B01.
export const B01_REGISTRY_VERSION = 'forge-workflow-b01-v1'
const CONFIG_DIGEST:Record<string,string> = {
  'asset.text@1':'e54ff7460cb64894336f95707cbc35a3cf90e4068ac657fd81a09f3b506f55e1',
  'asset.image@1':'4ddcf6eb9fcf4dbb413bbe9f7ecebac73046fada177ae08c2ad5f2c0604dfa0f',
  'ai.text.generate@1':'1f575ba1a81eed7d7bbb44e08c504971a60085c510457682d31f2f0385bdc30c',
  'ai.image.generate@1':'1f575ba1a81eed7d7bbb44e08c504971a60085c510457682d31f2f0385bdc30c',
  'processing.background.remove@1':'44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a',
  'ai.video.generate@1':'44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a',
  'ai.model3d.generate@1':'44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a',
  'control.condition@1':'44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a',
  'output.save-asset@1':'57a48408031211f386f4d4d4b0aa9c029ba6d2c9f3a1ab2da06ec53235305a4b',
}
const port = (id:string,direction:'input'|'output',dataType:WorkflowPort['dataType'],required=false):WorkflowPort => ({id,name:id,direction,dataType,required})
const manifest = (typeId:string,category:NodeManifest['category'],inputs:WorkflowPort[],outputs:WorkflowPort[],properties:ConfigSchema['properties'],providerRequirement:NodeManifest['providerRequirement']=null):NodeManifest => ({
  typeId,category,title:typeId,nodeSchemaVersion:1,registryVersion:B01_REGISTRY_VERSION,inputs,outputs,
  configSchema:{id:`${typeId}/config/1`,digest:CONFIG_DIGEST[typeId]??'',properties},
  capability:providerRequirement?'provider':'reference',availability:'unsupported',executable:false,executorId:null,adapterVersion:null,
  permissions:[category==='asset'?'asset.read':category==='output'?'asset.write':'workflow.execute'],providerRequirement,
  errorClassification:['validation','authorization','capability','transient','definitive','outcome_unknown'],
})
const catalog = createNodeRegistry([
  manifest('asset.text@1','asset',[],[port('text','output','text@1')],{text:{type:'string',required:true}}),
  manifest('asset.image@1','asset',[],[port('image','output','material.image@1')],{assetId:{type:'string',required:true},versionId:{type:'string',required:true}}),
  manifest('ai.text.generate@1','ai',[port('prompt','input','text@1',true)],[port('text','output','text@1')],{model:{type:'string',required:true}}, {kind:'text'}),
  manifest('ai.image.generate@1','ai',[port('prompt','input','text@1',true)],[port('image','output','material.image@1')],{model:{type:'string',required:true}}, {kind:'image'}),
  manifest('processing.background.remove@1','processing',[port('image','input','material.image@1',true)],[port('image','output','material.image@1')],{}),
  manifest('ai.video.generate@1','ai',[port('prompt','input','text@1',true)],[port('video','output','material.video@1')],{}, {kind:'video'}),
  manifest('ai.model3d.generate@1','ai',[port('prompt','input','text@1',true)],[port('model','output','material.model3d@1')],{}, {kind:'model3d'}),
  manifest('control.condition@1','control',[port('value','input','json@1',true)],[port('result','output','boolean@1')],{}),
  manifest('output.save-asset@1','output',[port('image','input','material.image@1',true)],[port('version','output','asset-version@1')],{name:{type:'string',required:true}}),
])
if (!catalog.ok) throw new Error('Invalid built-in workflow catalog')
export const workflowNodeRegistry = catalog.value

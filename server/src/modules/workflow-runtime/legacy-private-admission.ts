import {readWorkflowDefinition} from '../../../../src/infrastructure/repository/workflow-graph.ts'
import {createNodeRegistry,workflowNodeRegistry} from '../../../../src/infrastructure/repository/workflow-node-registry.ts'
import type {WorkflowExecution} from '../../../../src/infrastructure/repository/domain.ts'
import type {WorkflowExecutionSnapshot} from './persistence.ts'
import {isCanvasOutputGenerator} from './executor.ts'
import {hashWorkflowValue,verifyWorkflowExecutionSnapshot} from './snapshot-integrity.ts'

/** Only an intact old admission can retain its old session-independent Worker lifetime.
 * New private admissions always write actorSessionId; missing fields alone are never evidence. */
export function isLegacyPrivateAdmission(execution:WorkflowExecution,snapshot:WorkflowExecutionSnapshot,hash:string):boolean {
  try{
    if(!verifyWorkflowExecutionSnapshot(execution,snapshot,hash)||snapshot.schemaVersion!==1||
      Object.hasOwn(snapshot,'actorSessionId')||Object.hasOwn(snapshot,'canvasOutput')||
      snapshot.projectId!==execution.projectId||snapshot.workflowId!==execution.workflowDefinitionId||
      snapshot.definitionRevision!==execution.workflowRevision||!snapshot.executionPlan?.bindings.length)return false
    const manifests=new Map(workflowNodeRegistry.manifests.map(item=>[JSON.stringify([item.typeId,item.nodeSchemaVersion,item.registryVersion]),item]))
    for(const binding of snapshot.executionPlan.bindings){
      if(!binding.manifest||binding.manifest.typeId!==binding.type||binding.manifest.registryVersion!==binding.registryVersion||
        binding.manifest.nodeSchemaVersion!==binding.nodeSchemaVersion||binding.manifest.executorId!==binding.executorId||
        binding.manifest.adapterVersion!==binding.executorVersion)return false
      manifests.set(JSON.stringify([binding.type,binding.nodeSchemaVersion,binding.registryVersion]),binding.manifest)
    }
    const built=createNodeRegistry([...manifests.values()])
    if(!built.ok)return false
    const registry=built.value
    const stored=readWorkflowDefinition(execution.definitionSnapshot,registry),normalized=readWorkflowDefinition(snapshot.normalizedGraph,registry)
    if(!stored.ok||!normalized.ok||hashWorkflowValue(stored.value.definition)!==hashWorkflowValue(normalized.value.definition)||
      normalized.value.definition.nodes.some(isCanvasOutputGenerator))return false
    return snapshot.executionPlan.bindings.every(binding=>normalized.value.definition.nodes.some(node=>
      node.id===binding.nodeId&&node.type===binding.type&&node.registryVersion===binding.registryVersion&&node.nodeSchemaVersion===binding.nodeSchemaVersion))
  }catch{return false}
}

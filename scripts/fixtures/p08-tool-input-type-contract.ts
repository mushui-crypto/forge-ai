import {validateToolInput,type AgentToolName} from '../../src/shared/agent-tool-input.ts'
import type {PlannedTool} from '../../src/infrastructure/repository/agent-runtime-repository.ts'

type Equal<A,B>=(<T>()=>T extends A?1:2) extends (<T>()=>T extends B?1:2)?true:false
const unchanged:Equal<PlannedTool,AgentToolName>=true
const frozen:Equal<AgentToolName,'project_context.get'|'canvas.list'|'asset.list'|'canvas_object.create_text'|'asset_specification.create'>=true
const value:unknown={}
if(validateToolInput('project_context.get',value)){
  const narrowed:Record<string,unknown>=value
  void narrowed
}
// @ts-expect-error Unknown runtime fallthrough is outside the public union.
validateToolInput('unknown',{})
void unchanged
void frozen

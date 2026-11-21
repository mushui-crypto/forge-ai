import {Button} from '@/components/ui/button'
import type {WorkflowOutputDeclaration} from '@/infrastructure/repository/domain'
import {WORKFLOW_OUTPUT_NAME_MAX_LENGTH} from '@/infrastructure/repository/workflow-graph'
import {WorkflowOutputNode,workflowOutputKind} from './WorkflowOutputNode'

export function WorkflowPortOutputSettings({outputs,disabled,onRename,onRemove}: {
  outputs:readonly {output:WorkflowOutputDeclaration;sourceLabel:string;dataType:string}[]
  disabled?:boolean
  onRename:(output:WorkflowOutputDeclaration,name:string)=>void
  onRemove:(output:WorkflowOutputDeclaration)=>void
}){
  if(!outputs.length)return null
  return <section className="workflow-editor-output-settings" aria-label="流程结果">
    <h3>流程结果</h3>
    <ul className="workflow-output-nodes">{outputs.map(({output,sourceLabel,dataType},index)=>{
      const kind=workflowOutputKind(dataType)
      const nameMissing=!output.name.trim()
      return <li key={JSON.stringify([output.nodeId,output.portId])}>
        <WorkflowOutputNode index={outputs.length>1?index:undefined} kind={kind} showPort={false}
          status={kind?undefined:<span className="workflow-output-status">{dataType}</span>}
          actions={<Button type="button" variant="outline" size="sm" disabled={disabled}
            aria-label={`取消 ${sourceLabel} 的流程结果`} onClick={()=>onRemove(output)}>取消流程结果</Button>}>
          <label className="workflow-inspector-field"><span>结果名称</span>
            <input className="workspace-field" value={output.name} maxLength={WORKFLOW_OUTPUT_NAME_MAX_LENGTH} required
              disabled={disabled} aria-label={`结果名称 · ${sourceLabel}`} aria-invalid={nameMissing||undefined}
              onChange={event=>onRename(output,event.target.value)}/>
          </label>
          <div className="workflow-output-field"><span>数据来源</span><span>{sourceLabel}</span></div>
        </WorkflowOutputNode>
      </li>
    })}</ul>
  </section>
}

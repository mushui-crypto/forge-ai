import {useRef,useState} from 'react'
import {Select} from '../ui/select'
import type {WorkflowDefinitionV2} from '@/infrastructure/repository/domain'
import type {NodeManifest} from '@/infrastructure/repository/workflow-node-registry'
import {workflowImageSizes,supportsImageSizeSelection} from '@/infrastructure/repository/workflow-image-sizes'
import {imageResolutionManifest} from '@/server-mode/workflow-editor-manifests'

type Node=WorkflowDefinitionV2['nodes'][number]
export function CanvasOutputSettings({node,models,manifests,disabled,onChange}:{
  node:Node;models:readonly string[];manifests:readonly NodeManifest[];disabled:boolean
  onChange:(parameters:Record<string,string|number|boolean>)=>Promise<void>
}){
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const request=useRef(false)
  const parameters=(node.parameters??{}) as Record<string,string|number|boolean>
  const model=typeof parameters.model==='string'?parameters.model:''
  const resolution=imageResolutionManifest(node,manifests)
  async function change(key:string,value:string){
    if(disabled||request.current)return
    request.current=true;setBusy(true);setError('')
    try{await onChange({...parameters,[key]:value})}
    catch(cause){setError(cause instanceof Error?cause.message:'无法保存 Output 参数。')}
    finally{request.current=false;setBusy(false)}
  }
  return <section className="canvas-side-section canvas-output-settings" aria-label="Output 参数" aria-busy={busy}>
    <h3>生成参数</h3>
    <label className="canvas-field"><span>模型</span>
      <Select label="Output 模型" appearance="workspace" value={model} disabled={disabled||busy||!models.length}
        options={[...new Set([...(model?[model]:[]),...models])].map(value=>({value,label:value,disabled:!models.includes(value)}))}
        onValueChange={value=>void change('model',value)}/>
    </label>
    {resolution&&supportsImageSizeSelection(model)&&<label className="canvas-field"><span>分辨率</span>
      <Select label="Output 分辨率" appearance="workspace" value={String(parameters.size??workflowImageSizes[0])} disabled={disabled||busy}
        options={workflowImageSizes.map(size=>({value:size,label:size.replace('x',' × ')}))}
        onValueChange={value=>void change('size',value)}/>
    </label>}
    {busy&&<p role="status">正在保存…</p>}
    {error&&<p role="alert">{error}</p>}
  </section>
}

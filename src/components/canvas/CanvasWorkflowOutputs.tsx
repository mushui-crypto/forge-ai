import {EmptyState} from '@/components/ui/empty-state'
import {useEffect,useState} from 'react'
import {ApiClientError,apiClient} from '@/api/client'
import {Button} from '../ui/button'

import {OutputPreview} from '@/server-mode/WorkflowOutputCards'
import {OutputCardAssetDialog} from '@/server-mode/OutputCardAssetDialog'
import {CanvasTextPromotion} from '@/server-mode/CanvasTextPromotion'
import type {PromotedAsset} from '@/server-mode/promotion-intent'

type OutputSlot={outputId:string;dataType:string;simulation:boolean;mediaType?:string;promotedAssetId?:string|null}
type OutputPage={items:{nodeRunId:string;slots:OutputSlot[]}[];nextCursor:string|null}
type TextOutput={outputId:string;value:string;simulation:boolean}
type ReadState={outputs:TextOutput[];images:OutputSlot[]}|{error:string}

export function CanvasWorkflowOutputs({projectId,actorId,runId,nodeRunIds,workflowName,finishedAt,canPromote,onOpenAsset,image=false}:{
  projectId:string;actorId:string;runId:string;nodeRunIds:string;workflowName:string;finishedAt:string;canPromote:boolean
  image?:boolean
  onOpenAsset?:(target:PromotedAsset)=>void
}){
  const [state,setState]=useState<ReadState|null>(null)
  const [readAttempt,setReadAttempt]=useState(0)
  const [promoted,setPromoted]=useState<Record<string,boolean>>({})
  const label=image?'图片结果':'文本结果'
  const projectPath=`/api/v1/projects/${encodeURIComponent(projectId)}` as const
  const path=`${projectPath}/workflows/executions/${encodeURIComponent(runId)}/outputs` as const
  useEffect(()=>{
    const abort=new AbortController()
    const nodes=new Set(nodeRunIds.split(','))
    async function load(){
      const slots=new Map<string,OutputSlot>()
      let cursor:string|null=null
      do{
        const page:OutputPage=await apiClient.get<OutputPage>(cursor?`${path}?cursor=${encodeURIComponent(cursor)}`:path,abort.signal)
        for(const row of page.items){
          if(!nodes.has(row.nodeRunId))continue
          for(const slot of row.slots)if(slot.dataType===(image?'material.image@1':'text@1'))slots.set(slot.outputId,slot)
        }
        cursor=page.nextCursor
      }while(cursor)
      if(image)return {outputs:[],images:[...slots.values()]}
      const outputs=await Promise.all([...slots.values()].map(async ({outputId,simulation})=>{
        const content=await apiClient.get<{outputId:string;value:unknown}>(`${path}/${encodeURIComponent(outputId)}/content`,abort.signal)
        if(content.outputId!==outputId||typeof content.value!=='string')throw Error('Invalid Text Output')
        return {outputId,value:content.value,simulation}
      }))
      return {outputs,images:[]}
    }
    void load().then(result=>{
      if(!abort.signal.aborted)setState(result)
    }).catch(error=>{
      if(!abort.signal.aborted)setState({error:error instanceof ApiClientError&&[401,403,404].includes(error.status)
        ?`${label}不可用，请检查项目权限。`:`读取${label}失败。`})
    })
    return ()=>abort.abort()
  },[path,nodeRunIds,readAttempt,image,label])

  return <section aria-label={label}>
    <h4>{label}</h4>
    {!state?<p role="status">正在读取{label}…</p>:'error' in state?<>
      <p className="execution-error" role="alert">{state.error}</p>
      <Button type="button" onClick={()=>{setState(null);setReadAttempt(value=>value+1)}}>重新读取{label}</Button>
    </>:image&&state.images.length?<ul className="output-card-items">
      {state.images.map((slot,index)=>{
        const outputPath=`${path}/${encodeURIComponent(slot.outputId)}` as const
        return <OutputPreview key={slot.outputId} item={{...slot,executionId:runId}} index={index}
          path={`${outputPath}/content`} actions={<>
            {slot.simulation&&<span>Fixture</span>}
            {(promoted[slot.outputId]||slot.promotedAssetId)?<span role="status">已保存为资产</span>:canPromote&&
              <OutputCardAssetDialog path={`${outputPath}/promote`} projectPath={projectPath} userId={actorId}
                outputId={slot.outputId} image disabled={false}
                onSaved={()=>setPromoted(current=>({...current,[slot.outputId]:true}))}/>}
          </>}/>
      })}
    </ul>:state.outputs.length?state.outputs.map(output=><article key={output.outputId} className="canvas-text-result">
      <p><span>Text · 成功</span><time dateTime={finishedAt}>{new Date(finishedAt).toLocaleString('zh-CN')}</time>{output.simulation&&<span>Fixture</span>}</p>
      <p className="execution-text-output">{output.value}</p>
      {canPromote&&onOpenAsset&&<CanvasTextPromotion projectId={projectId} actorId={actorId} runId={runId} outputId={output.outputId}
        workflowName={workflowName} finishedAt={finishedAt} onOpenAsset={onOpenAsset}/>}
    </article>)
      :<EmptyState compact title={`暂无已提交的${label}`}/>}
  </section>
}

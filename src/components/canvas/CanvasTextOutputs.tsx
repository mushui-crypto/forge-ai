import {useEffect,useState} from 'react'
import {ApiClientError,apiClient} from '@/api/client'
import {Button} from '../ui/button'

import {CanvasTextPromotion} from '@/server-mode/CanvasTextPromotion'
import type {PromotedAsset} from '@/server-mode/promotion-intent'

type OutputSlot={outputId:string;dataType:string;simulation:boolean}
type OutputPage={items:{nodeRunId:string;slots:OutputSlot[]}[];nextCursor:string|null}
type TextOutput={outputId:string;value:string;simulation:boolean}
type ReadState={outputs:TextOutput[]}|{error:string}

export function CanvasTextOutputs({projectId,actorId,runId,nodeRunIds,workflowName,finishedAt,canPromote,onOpenAsset}:{
  projectId:string;actorId:string;runId:string;nodeRunIds:string;workflowName:string;finishedAt:string;canPromote:boolean
  onOpenAsset?:(target:PromotedAsset)=>void
}){
  const [state,setState]=useState<ReadState|null>(null)
  const [readAttempt,setReadAttempt]=useState(0)
  const path=`/api/v1/projects/${encodeURIComponent(projectId)}/workflows/executions/${encodeURIComponent(runId)}/outputs` as const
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
          for(const slot of row.slots)if(slot.dataType==='text@1')slots.set(slot.outputId,slot)
        }
        cursor=page.nextCursor
      }while(cursor)
      return Promise.all([...slots.values()].map(async ({outputId,simulation})=>{
        const content=await apiClient.get<{outputId:string;value:unknown}>(`${path}/${encodeURIComponent(outputId)}/content`,abort.signal)
        if(content.outputId!==outputId||typeof content.value!=='string')throw Error('Invalid Text Output')
        return {outputId,value:content.value,simulation}
      }))
    }
    void load().then(outputs=>{
      if(!abort.signal.aborted)setState({outputs})
    }).catch(error=>{
      if(!abort.signal.aborted)setState({error:error instanceof ApiClientError&&[401,403,404].includes(error.status)
        ?'文本结果不可用，请检查项目权限。':'读取文本结果失败。'})
    })
    return ()=>abort.abort()
  },[path,nodeRunIds,readAttempt])

  return <section aria-label="文本结果">
    <h4>文本结果</h4>
    {!state?<p role="status">正在读取文本结果…</p>:'error' in state?<>
      <p className="execution-error" role="alert">{state.error}</p>
      <Button type="button" onClick={()=>{setState(null);setReadAttempt(value=>value+1)}}>重新读取文本结果</Button>
    </>:state.outputs.length?state.outputs.map(output=><article key={output.outputId} className="canvas-text-result">
      <p><span>Text · 成功</span><time dateTime={finishedAt}>{new Date(finishedAt).toLocaleString('zh-CN')}</time>{output.simulation&&<span>Fixture</span>}</p>
      <p className="execution-text-output">{output.value}</p>
      {canPromote&&onOpenAsset&&<CanvasTextPromotion projectId={projectId} actorId={actorId} runId={runId} outputId={output.outputId}
        workflowName={workflowName} finishedAt={finishedAt} onOpenAsset={onOpenAsset}/>}
    </article>)
      :<p>此运行没有已提交的文本结果。</p>}
  </section>
}

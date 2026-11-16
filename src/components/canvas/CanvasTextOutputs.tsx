import {useEffect,useState} from 'react'
import {ApiClientError,apiClient} from '@/api/client'
import {Button} from '../ui/button'

type OutputSlot={outputId:string;dataType:string}
type OutputPage={items:{nodeRunId:string;slots:OutputSlot[]}[];nextCursor:string|null}
type TextOutput={outputId:string;value:string}
type ReadState={outputs:TextOutput[]}|{error:string}

export function CanvasTextOutputs({projectId,runId,nodeRunIds}:{
  projectId:string;runId:string;nodeRunIds:string
}){
  const [state,setState]=useState<ReadState|null>(null)
  const [readAttempt,setReadAttempt]=useState(0)
  const path=`/api/v1/projects/${encodeURIComponent(projectId)}/workflows/executions/${encodeURIComponent(runId)}/outputs` as const
  useEffect(()=>{
    const abort=new AbortController()
    const nodes=new Set(nodeRunIds.split(','))
    async function load(){
      const ids=new Set<string>()
      let cursor:string|null=null
      do{
        const page:OutputPage=await apiClient.get<OutputPage>(cursor?`${path}?cursor=${encodeURIComponent(cursor)}`:path,abort.signal)
        for(const row of page.items){
          if(!nodes.has(row.nodeRunId))continue
          for(const slot of row.slots)if(slot.dataType==='text@1')ids.add(slot.outputId)
        }
        cursor=page.nextCursor
      }while(cursor)
      return Promise.all([...ids].map(async outputId=>{
        const content=await apiClient.get<{outputId:string;value:unknown}>(`${path}/${encodeURIComponent(outputId)}/content`,abort.signal)
        if(content.outputId!==outputId||typeof content.value!=='string')throw Error('Invalid Text Output')
        return {outputId,value:content.value}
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
    </>:state.outputs.length?state.outputs.map(output=><p key={output.outputId} className="execution-text-output">{output.value}</p>)
      :<p>此运行没有已提交的文本结果。</p>}
  </section>
}

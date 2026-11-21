import {useEffect,useState} from 'react'
import {canvasOutputProblem,readCanvasOutputExecution,type CanvasOutput} from '@/services/workflow/canvas-output'
import type {RunDetail} from '@/services/workflow/canvas-execution'

export function useCanvasOutputExecution(projectId:string,output:CanvasOutput){
  const [attempt,setAttempt]=useState(0)
  const key=JSON.stringify([projectId,output.id,output.lastExecutionId,output.executionState,attempt])
  const [state,setState]=useState<{key:string;run?:RunDetail;error?:string}>()
  useEffect(()=>{
    if(!output.lastExecutionId)return
    const controller=new AbortController()
    void readCanvasOutputExecution(projectId,output.lastExecutionId,controller.signal).then(run=>{
      if(!controller.signal.aborted)setState({key,run})
    }).catch(cause=>{
      if(!controller.signal.aborted)setState({key,error:canvasOutputProblem(cause,'读取执行详情失败。')})
    })
    return ()=>controller.abort()
  },[projectId,output.lastExecutionId,key])
  const current=state?.key===key?state:undefined
  return {run:current?.run??null,error:current?.error,retry:()=>setAttempt(value=>value+1)}
}

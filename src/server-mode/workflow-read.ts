import {useEffect,useState} from 'react'
import {ApiClientError,apiClient} from '@/api/client'

export function workflowReadError(cause:unknown) {
  if(cause instanceof ApiClientError&&[401,403,404].includes(cause.status))return '记录不可用，或当前账号没有访问权限。'
  return cause instanceof Error?cause.message:'读取 Workflow 失败。'
}
type ReadState<T>={data:T|null;error:string;status?:number;loading:boolean}
export function useWorkflowRead<T>(path:`/api/v1/${string}`|null, shouldRefresh?:(data:T)=>boolean) {
  const [state,setState]=useState<ReadState<T>&{path:string|null}>({data:null,error:'',loading:true,path:null})
  const [attempt,setAttempt]=useState(0)
  useEffect(()=>{
    if(!path)return
    const abort=new AbortController()
    setState({path,data:null,error:'',loading:true})
    let timer:ReturnType<typeof setTimeout>|undefined
    const read=()=>apiClient.get<T>(path,abort.signal).then(data=>{
      if(abort.signal.aborted)return
      setState({path,data,error:'',loading:false})
      if(shouldRefresh?.(data))timer=setTimeout(read,5000)
    }).catch(cause=>{
      if(!abort.signal.aborted)setState({path,data:null,error:workflowReadError(cause),status:cause instanceof ApiClientError?cause.status:undefined,loading:false})
    })
    void read()
    return ()=>{clearTimeout(timer);abort.abort()}
  },[path,attempt,shouldRefresh])
  return {...(path&&state.path===path?state:{data:null,error:'',status:undefined,loading:Boolean(path)}),retry:()=>setAttempt(current=>current+1)}
}

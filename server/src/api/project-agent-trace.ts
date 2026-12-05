import type { RecordRequestRoute } from './request-route.ts'
import type { PoolClient } from 'pg'
import { IdentityError } from '../modules/identity/service.ts'
import { isAgentTraceEnabled } from '../config/env.ts'
import { listTraces, readTrace, traceFilters } from '../modules/agent-runtime/trace-read.ts'
import { BusinessApiError } from './business-error.ts'

// Authentication, client lifetime and denial audit remain owned by the router.
export async function handleProjectAgentTrace(
  {method,route,path,url,projectId,storageAvailable}:{method:string;route:string[];path:string;url:string|undefined;projectId:string;storageAvailable:boolean},
  db:PoolClient, authorize:()=>Promise<unknown>, finishRead:()=>Promise<void>,recordRoute:RecordRequestRoute=()=>{},
) {
  recordRoute('/api/v1/projects/:projectId/agent-traces')
  let result:unknown
  if(method!=='GET'||!isAgentTraceEnabled())
    throw new BusinessApiError(404,'NOT_FOUND','执行追踪不可用。')
  try { await authorize() }
  catch (error) {
    if(error instanceof IdentityError&&error.status===404)throw new BusinessApiError(404,'NOT_FOUND','执行追踪不可用。')
    throw error
  }
  await db.query("SET LOCAL statement_timeout = '3s'")
  const params=new URL(url||path,'http://localhost').searchParams
  if(route.length>1&&params.size)throw new BusinessApiError(422,'VALIDATION','该接口不接受查询参数。')
  if(route.length===2&&route[1]==='access'){
    result={enabled:true}
  }else if(route.length===1){
    const filters=traceFilters(params)
    if(!filters)throw new BusinessApiError(422,'VALIDATION','筛选条件或分页游标无效。')
    result=await listTraces(db,projectId,filters)
  }else if(route.length===3&&(route[1]==='runs'||route[1]==='tasks')){
    result=await readTrace(db,projectId,route[1],route[2]!,storageAvailable)
  }
  if(!result)throw new BusinessApiError(404,'NOT_FOUND','执行追踪不可用。')
  await finishRead()
  return {status:200,data:result}
}

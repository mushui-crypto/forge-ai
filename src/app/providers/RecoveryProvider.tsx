import {createContext,useCallback,useContext,useEffect,useMemo,useRef,useState,type ReactNode} from 'react'
import {useProjects} from './ProjectProvider.tsx'
import {useServiceAccess} from './ServiceProvider.tsx'
import type {AppAccess} from '../bootstrap/runtime.ts'

export type RecoveryFailure={operationId:string;code:string;message:string;canRetainAgentAsset?:boolean}
export type RecoveryStatus={projectId:string;phase:'idle'|'recovering'|'completed'|'failed';recovered:number;failures:RecoveryFailure[];revision:number;retry:()=>void;retainAgentAsset:(operationId:string)=>Promise<void>}
const Context=createContext<RecoveryStatus|null>(null)

/** Processes one page at a time and keeps failures in the Journal for a later retry. */
export async function recoverProjectQueue(access:AppAccess,projectId:string,continueWork:()=>boolean=()=>true,onProgress?:(completed:number)=>void){
 const scope={kind:'project' as const,projectId},failures:RecoveryFailure[]=[];let cursor:string|undefined,recovered=0
 do{
  if(!continueWork())return{recovered,failures,cancelled:true}
  const page=await access.recovery.pending({scope,cursor});if(!page.ok){failures.push({operationId:'',code:page.error.code,message:page.error.message});break}
  for(const operation of page.value.items){
   if(!continueWork())return{recovered,failures,cancelled:true}
   const result=await access.recovery.recover({scope,operationId:operation.id,actorId:'local-user',idempotencyKey:`automatic-recovery:${operation.id}`})
   if(result.ok){recovered++;onProgress?.(recovered)}else failures.push({operationId:operation.id,code:result.error.code,message:result.error.message,canRetainAgentAsset:operation.service==='CanvasService'&&operation.operationName==='linkAgentOutput'})
  }
  cursor=page.value.nextCursor??undefined
 }while(cursor)
 return{recovered,failures,cancelled:false}
}

export function RecoveryProvider({children}:{children:ReactNode}){
 const {currentId,status}=useProjects(),runtime=useServiceAccess(),generation=useRef(0),[attempt,setAttempt]=useState(0)
 const [state,setState]=useState<Omit<RecoveryStatus,'retry'|'retainAgentAsset'>>({projectId:'',phase:'idle',recovered:0,failures:[],revision:0})
 const retry=useCallback(()=>setAttempt(value=>value+1),[])
 const retainAgentAsset=useCallback(async(operationId:string)=>{const access=await runtime.connectExisting();if(!access.ok)return;const result=await access.value.recovery.retainAgentAsset({scope:{kind:'project',projectId:currentId},operationId,actorId:'local-user',idempotencyKey:`retain-agent-asset:${operationId}`});if(result.ok)retry();else setState(old=>({...old,failures:old.failures.map(f=>f.operationId===operationId?{...f,message:result.error.message}:f)}))},[currentId,retry,runtime])
 useEffect(()=>{
  const current=++generation.current;if(status!=='ready'||!currentId)return
  const active=()=>generation.current===current
  setState(old=>({projectId:currentId,phase:'recovering',recovered:0,failures:[],revision:old.revision}))
  void (async()=>{try{const access=await runtime.connectExisting();if(!active())return;if(!access.ok){setState(old=>({...old,phase:'failed',failures:[{operationId:'',code:access.error.code,message:access.error.message}]}));return}
   const result=await recoverProjectQueue(access.value,currentId,active,count=>{if(active())setState(old=>({...old,recovered:count}))});if(!active()||result.cancelled)return
   setState(old=>({...old,phase:result.failures.length?'failed':'completed',recovered:result.recovered,failures:result.failures,revision:old.revision+(result.recovered?1:0)}))
  }catch{if(active())setState(old=>({...old,phase:'failed',failures:[{operationId:'',code:'RECOVERY_REQUIRED',message:'无法检查恢复记录，请重试。'}]}))}})()
  return()=>{generation.current++}
 },[attempt,currentId,runtime,status])
 const value=useMemo(()=>({...state,retry,retainAgentAsset}),[state,retry,retainAgentAsset])
 return <Context.Provider value={value}>{children}</Context.Provider>
}
export function useRecovery(){const value=useContext(Context);if(!value)throw new Error('RecoveryProvider is missing');return value}

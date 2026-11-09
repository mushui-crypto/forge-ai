import {createContext,useCallback,useContext,useEffect,useMemo,useState,type ReactNode} from 'react'
import {useServiceAccess} from './ServiceProvider.tsx'
import {contractError,fail,ok,type Result} from '../../infrastructure/result/result.ts'
import type {AppAccess} from '../bootstrap/runtime.ts'

const preferenceKey='forge-ui-current-project-v1'
import {projectContextConstraints,projectDetailView,type ProjectView} from '../../presentation/project.ts'
export type {ProjectView} from '../../presentation/project.ts'
function readPreference():string{try{return localStorage.getItem(preferenceKey)||''}catch{return ''}}
function writePreference(id:string):boolean{try{localStorage.setItem(preferenceKey,id);return true}catch{return false}}
type Status='loading'|'ready'|'error'
type ProjectContextValue={status:Status;error:string;preferenceError:string;projects:ProjectView[];currentId:string;select:(id:string)=>void;refresh:()=>Promise<void>;initialize:()=>Promise<void>;create:(input:{name:string;description:string;style:string;genre:string;key:string})=>Promise<Result<ProjectView>>;update:(input:{id:string;expectedRevision:number;name:string;description:string;style:string;genre:string;specs:Record<string,string>;constraints:string[];key:string})=>Promise<Result<ProjectView>>}
const Context=createContext<ProjectContextValue|null>(null)
export function ProjectProvider({children}:{children:ReactNode}){
 const runtime=useServiceAccess(),[access,setAccess]=useState<AppAccess|null>(null),[status,setStatus]=useState<Status>('loading'),[error,setError]=useState(''),[projects,setProjects]=useState<ProjectView[]>([]),[currentId,setCurrentId]=useState(readPreference),[preferenceError,setPreferenceError]=useState('')
 const load=useCallback(async(value:AppAccess)=>{try{const list=await value.project.list();if(!list.ok){setError(list.error.message);setStatus('error');return false}const records=await Promise.all(list.value.map(async p=>({detail:await value.project.get(p.id),assets:await value.asset.list(p.id)})));const bad=records.find(x=>!x.detail.ok||!x.assets.ok);if(bad){const failure=!bad.detail.ok?bad.detail:!bad.assets.ok?bad.assets:null;if(failure&&!failure.ok)setError(failure.error.message);setStatus('error');return false}const items=records.flatMap(x=>x.detail.ok&&x.assets.ok?[{...projectDetailView(x.detail.value),assetCount:x.assets.value.length}]:[]);setProjects(items);setCurrentId(old=>{const next=items.some(p=>p.id===old)?old:(items[0]?.id||'');return next});setError('');setStatus('ready');return true}catch{setError('无法读取项目，请重试。');setStatus('error');return false}},[])
 const connect=useCallback(async(fresh:boolean)=>{setStatus('loading');const result=await(fresh?runtime.initializeFresh():runtime.connectExisting());if(!result.ok){setError(result.error.message);setStatus('error');return}setAccess(result.value);await load(result.value)},[runtime,load])
 useEffect(()=>{void connect(false)},[connect])
 useEffect(()=>{if(currentId)setPreferenceError(writePreference(currentId)?'':'项目选择无法保存，刷新后可能需要重新选择。')},[currentId])
 const select=useCallback((id:string)=>{if(projects.some(p=>p.id===id)){setCurrentId(id)}},[projects])
 const create=useCallback(async(input:{name:string;description:string;style:string;genre:string;key:string}):Promise<Result<ProjectView>>=>{
  if(!access)return fail(contractError('STORAGE_UNAVAILABLE','项目服务尚未就绪。',true))
  try{const result=await access.project.create({actorId:'local-user',idempotencyKey:input.key,name:input.name,context:{description:input.description,visualStyle:input.style,constraints:projectContextConstraints([],input.genre,{})},gameSpec:null});if(!result.ok)return result
  const detail=await access.project.get(result.value.id);if(!detail.ok)return fail(contractError('RECOVERY_REQUIRED','项目已创建，但读取结果失败，请重新加载。',true,{entityId:result.value.id}))
  const item={...projectDetailView(detail.value),assetCount:0};setProjects(old=>old.some(p=>p.id===item.id)?old:[...old,item]);setCurrentId(item.id);return ok(item)}catch{return fail(contractError('RECOVERY_REQUIRED','创建状态未知，请保留表单并重试。',true))}
 },[access])
 const update=useCallback(async(input:{id:string;expectedRevision:number;name:string;description:string;style:string;genre:string;specs:Record<string,string>;constraints:string[];key:string}):Promise<Result<ProjectView>>=>{
  if(!access)return fail(contractError('STORAGE_UNAVAILABLE','项目服务尚未就绪。',true))
  try{const result=await access.project.updateDetails({projectId:input.id,expectedRevision:input.expectedRevision,actorId:'local-user',idempotencyKey:input.key,name:input.name,context:{description:input.description,visualStyle:input.style,constraints:projectContextConstraints(input.constraints,input.genre,input.specs)}});if(!result.ok)return result
  const item=projectDetailView(result.value);setProjects(old=>old.map(p=>p.id===item.id?{...item,assetCount:p.assetCount}:p));return ok(item)}catch{return fail(contractError('RECOVERY_REQUIRED','保存状态未知，请保留表单并重试。',true))}
 },[access])
 const value=useMemo(()=>({status,error,preferenceError,projects,currentId,select,refresh:async()=>{if(access)await load(access);else await connect(false)},initialize:async()=>connect(true),create,update}),[status,error,preferenceError,projects,currentId,select,access,load,connect,create,update])
 return <Context.Provider value={value}>{children}</Context.Provider>
}
export function useProjects(){const value=useContext(Context);if(!value)throw new Error('ProjectProvider is missing');return value}

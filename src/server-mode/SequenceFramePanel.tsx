import {useState} from 'react'
import {Button} from '@/components/ui/button'
import {apiClient} from '@/api/client'
import {createSequenceFrameJob, retrySequenceFrameJob, runSequenceFrameJob, type SequenceAction, type SequenceAssetKind, type SequenceFrameJob} from '@/game/sequence-frame-pipeline'

export type SequenceFrameAdapter={produce:(input:{projectId:string;assetId:string;anchorId:string;action:SequenceAction;frameIndex:number;retry:number})=>Promise<{assetRef:string}>;removeBackground:(input:{projectId:string;assetRef:string})=>Promise<string>}
export function createProductionSequenceFrameAdapter():SequenceFrameAdapter{return {
 produce:async input=>apiClient.post<{assetRef:string}>(`/api/v1/projects/${encodeURIComponent(input.projectId)}/sequence-frames/generate` as `/api/v1/${string}`,{assetId:input.assetId,anchorId:input.anchorId,action:input.action,frameIndex:input.frameIndex,retry:input.retry}),
 removeBackground:async input=>{const result=await apiClient.post<{assetRef:string}>(`/api/v1/projects/${encodeURIComponent(input.projectId)}/sequence-frames/remove-background` as `/api/v1/${string}`,{assetRef:input.assetRef});return result.assetRef},
}}

export function SequenceFramePanel({projectId,anchorId,assetId,kind='character',adapter=createProductionSequenceFrameAdapter()}:{projectId:string;anchorId:string;assetId:string;kind?:SequenceAssetKind;adapter?:SequenceFrameAdapter}){
 const [job,setJob]=useState<SequenceFrameJob|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const execute=async(current:SequenceFrameJob,only?:{action?:SequenceAction;frameIndex?:number})=>{setBusy(true);setError('');try{setJob(await runSequenceFrameJob(current,{only,frameWidth:128,frameHeight:128,produce:input=>adapter.produce({...input,projectId,assetId,anchorId}),removeBackground:assetRef=>adapter.removeBackground({projectId,assetRef}).then(value=>value)}))}catch(reason){setError(reason instanceof Error?reason.message:'序列帧生成失败')}finally{setBusy(false)}}
 const start=()=>{setError('');const next=createSequenceFrameJob({id:`sequence-${assetId}`,assetId,kind,anchorId});setJob(next);void execute(next)}
 const run=async(only?:{action?:SequenceAction;frameIndex?:number})=>{if(job)await execute(job,only)}
 if(!job)return <section className="director-sequence-panel" aria-label="序列帧生产"><strong>概念锚点已确认</strong><p>自动生成角色 idle、move、action 序列帧。</p><Button type="button" size="sm" onClick={start}>开始生成序列帧</Button></section>
 const groups=[...new Set(job.tasks.map(task=>task.action))]
 return <section className="director-sequence-panel" aria-label="序列帧生产"><strong>序列帧 {job.status==='succeeded'?'已完成':job.status==='failed'?'部分失败':'处理中'}</strong><p>{job.spec?`${job.spec.frameCount} 帧 · ${job.spec.frameWidth}×${job.spec.frameHeight} · RGBA 透明`:'保留已完成帧，可局部重抽'}</p>{error&&<p role="alert">{error}</p>}{groups.map(action=>{const tasks=job.tasks.filter(task=>task.action===action);return <div key={action} className="director-sequence-action"><span>{action} · {tasks.filter(task=>task.status==='succeeded').length}/{tasks.length}</span><Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>void run({action})}>重抽动作</Button>{tasks.map(task=>task.status==='failed'&&<Button key={task.id} type="button" size="sm" variant="ghost" disabled={busy} onClick={()=>{setJob(retrySequenceFrameJob(job,{frameIndex:task.frameIndex,action}));void execute(retrySequenceFrameJob(job,{frameIndex:task.frameIndex,action}),{action,frameIndex:task.frameIndex})}}>重试第 {task.frameIndex+1} 帧</Button>)}</div>})}</section>
}

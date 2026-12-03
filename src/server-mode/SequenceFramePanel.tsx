import {useState} from 'react'
import {Button} from '@/components/ui/button'
import {createSequenceFrameJob, retrySequenceFrameJob, runSequenceFrameJob, type SequenceAction, type SequenceAssetKind, type SequenceFrameJob} from '@/game/sequence-frame-pipeline'

export function SequenceFramePanel({anchorId,assetId,kind='character'}:{anchorId:string;assetId:string;kind?:SequenceAssetKind}){
 const [job,setJob]=useState<SequenceFrameJob|null>(null),[busy,setBusy]=useState(false)
 const start=()=>{setJob(createSequenceFrameJob({id:`sequence-${assetId}`,assetId,kind,anchorId}));}
 const run=async(only?:{action?:SequenceAction;frameIndex?:number})=>{if(!job)return;setBusy(true);try{setJob(await runSequenceFrameJob(job,{only,frameWidth:128,frameHeight:128,produce:async input=>({assetRef:`${assetId}:${input.action}:${input.frameIndex}`}),removeBackground:async ref=>`transparent:${ref}`}))}finally{setBusy(false)}}
 if(!job)return <section className="director-sequence-panel" aria-label="序列帧生产"><strong>概念锚点已确认</strong><p>自动生成角色 idle、move、action 序列帧。</p><Button type="button" size="sm" onClick={start}>开始生成序列帧</Button></section>
 const groups=[...new Set(job.tasks.map(task=>task.action))]
 return <section className="director-sequence-panel" aria-label="序列帧生产"><strong>序列帧 {job.status==='succeeded'?'已完成':job.status==='failed'?'部分失败':'处理中'}</strong><p>{job.spec?`${job.spec.frameCount} 帧 · ${job.spec.frameWidth}×${job.spec.frameHeight} · RGBA 透明`:'保留已完成帧，可局部重抽'}</p>{groups.map(action=>{const tasks=job.tasks.filter(task=>task.action===action);return <div key={action} className="director-sequence-action"><span>{action} · {tasks.filter(task=>task.status==='succeeded').length}/{tasks.length}</span><Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>void run({action})}>重抽动作</Button>{tasks.map(task=>task.status==='failed'&&<Button key={task.id} type="button" size="sm" variant="ghost" disabled={busy} onClick={()=>{setJob(retrySequenceFrameJob(job,{frameIndex:task.frameIndex,action}));void run({action,frameIndex:task.frameIndex})}}>重试第 {task.frameIndex+1} 帧</Button>)}</div>})}</section>
}

import {VisualAnchorsPopover,useProjectVisualAnchors} from '../../src/components/canvas/VisualAnchorUI'
import React,{useState,useRef} from 'react'
import MembershipWorkspace from '../../src/membership/MembershipWorkspace'
import {WorkflowManagement} from '../../src/server-mode/WorkflowManagement'
import {createRoot} from 'react-dom/client'
import {SequenceFrameModal} from '../../src/components/canvas/SequenceFrameModal'
import {DangerConfirmation,type DangerAction} from '../../src/components/ui/danger-confirmation'
import {useUndoToast} from '../../src/components/ui/undo-toast'
import {Button} from '../../src/components/ui/button'
import '../../src/index.css'
import '../../src/components/canvas/canvas.css'
import type {SequenceJobView} from '../../src/game/sequence-frame-plan'

const now=new Date().toISOString()
const image='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#f79240"/></svg>')
const frame={anchorId:'anchor',perspective:'side' as const,facing:'right' as const,frameWidth:64,frameHeight:64,pivot:{x:32,y:62},actions:{idle:{frameIds:[image],frameCount:1}},updatedAt:now}
const job:SequenceJobView={id:'job',assetId:'object',state:'running',perspective:'side',facing:'right',mirrored:true,frameSize:64,anchorId:'anchor',directions:['right'],sheets:[{direction:'right',action:'idle',frameCount:4,state:'running',attempts:1,mirrorOf:null,frameRefs:[],error:null,startedAt:now,finishedAt:null}],error:null,createdAt:now,updatedAt:now,finishedAt:null,now,result:null}
function Fixture(){
 const anchors=useProjectVisualAnchors('project',{enabled:true,canEdit:true})
 const [open,setOpen]=useState(false),[active,setActive]=useState(false),[frames,setFrames]=useState(false),[notice,setNotice]=useState(''),[deleted,setDeleted]=useState(false),[danger,setDanger]=useState<DangerAction|null>(null),[tries,setTries]=useState(0),[generation,setGeneration]=useState(0)
 const [membersOpen,setMembersOpen]=useState(false)
 const [workflowOpen,setWorkflowOpen]=useState(false)
 const attempts=useRef(0)
 const toast=useUndoToast()
 return <main><VisualAnchorsPopover controller={anchors}/><Button onClick={()=>setMembersOpen(true)}>打开成员页</Button>{membersOpen&&<MembershipWorkspace embedded initialProjectId="project"/>}<Button onClick={()=>setWorkflowOpen(true)}>打开 Workflow 管理</Button>{workflowOpen&&<WorkflowManagement project={{id:'project'}} canEdit initialWorkflowId="wf-variant" onCanvas={()=>{}} onRun={async()=>{}}/>}<Button onClick={()=>{setActive(true);setOpen(true)}}>生成中序列帧</Button><Button onClick={()=>{setFrames(true);setActive(false);setOpen(true)}}>已有序列帧</Button><Button onClick={()=>setDanger({title:'永久删除「测试项目」？',description:'所有画布与资产将被永久清除，无法恢复。其他项目不受影响。',confirmLabel:'永久删除',opener:document.activeElement as HTMLElement,run:async()=>{setTries(++attempts.current);if(attempts.current===1)throw new Error('网络中断，请重试');setDeleted(true)}})}>删除项目</Button>
 <Button onClick={()=>{setDeleted(true);toast.notify('已移入垃圾箱',()=>setDeleted(false))}}>移入垃圾箱</Button><output aria-label="是否删除">{String(deleted)}</output><output aria-label="提交次数">{tries}</output><output aria-label="生成次数">{generation}</output><p role="status">{notice}</p><input aria-label="编辑文本" defaultValue="保护输入撤销"/>
 <SequenceFrameModal open={open} onOpenChange={setOpen} projectId="project" objectId="object" objectName="测试角色" anchorId="anchor" fallbackImageUrl={image} perspective="side" facing="right" canEdit onChangePerspective={()=>{}} onChangeFacing={()=>{}} onSaveSequenceFrames={()=>{}} onNotify={setNotice} sequenceFrames={frames?frame:undefined} job={active?job:undefined} onStop={async()=>setActive(false)} onGenerate={async()=>setGeneration(value=>value+1)} adapter={{}}/>
 {danger&&<DangerConfirmation action={danger} onClose={()=>setDanger(null)}/>} {toast.toast}</main>
}
createRoot(document.getElementById('root')!).render(<Fixture/> )

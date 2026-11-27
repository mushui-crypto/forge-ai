import {DangerConfirmation, type DangerAction} from '@/components/ui/danger-confirmation'
import {useState} from 'react'
import {previewLegacyReset,resetLegacyMock} from './legacy-reset.ts'
import {useServiceAccess} from '../providers/ServiceProvider.tsx'
export default function LegacyResetPanel(){
 const [preview,setPreview]=useState<string[]|null>(null),[message,setMessage]=useState('')
 const [confirmation,setConfirmation]=useState<DangerAction|null>(null)
 const controller=useServiceAccess()
 function inspect(){const result=previewLegacyReset(localStorage);if(result.ok){setPreview(result.value);setMessage('')}else setMessage(result.error.message)}
 function reset(){
   if(!preview)return
   setConfirmation({
     title:'清理所列数据？',
     description:`确认清理以下旧 Mock 数据？\n${preview.join('\n')||'无匹配数据'}\n新 IndexedDB 和素材不会被清理。`,
     confirmLabel:'清理',
     opener:document.activeElement instanceof HTMLElement?document.activeElement:null,
     run:async()=>{
       const result=resetLegacyMock(localStorage,preview)
       setPreview(null)
       setMessage(result.ok?`已清理 ${result.value.length} 个旧数据项。`:result.error.message)
     },
   })
 }
 async function seed(){const opened=await controller.initializeFresh();if(!opened.ok){setMessage(opened.error.message);return}for(const name of ['SoulPact','Ashfall'] as const){const result=await opened.value.development.seed(name);if(!result.ok){setMessage(result.error.message);return}}setMessage('测试项目已就绪。')}
 return <main className="panel panel-body">{confirmation&&<DangerConfirmation action={confirmation} onClose={()=>setConfirmation(null)}/>}<h1>开发工具：旧 Mock 清理</h1><p>清理前先查看范围。新 IndexedDB 和素材不会被清理。</p><button className="ui-button" onClick={inspect}>查看清理范围</button>{preview&&<><ul>{preview.map(key=><li key={key}>{key}</li>)}</ul>{preview.length===0&&<p>没有匹配项。</p>}<button className="ui-button" onClick={reset}>清理所列数据</button></>}<h2>测试项目</h2><p>显式初始化当前浏览器的新库并创建 SoulPact 和 Ashfall；如果原数据库被清除，请先检查备份。</p><button className="ui-button" onClick={()=>void seed()}>初始化并创建测试项目</button><p role="status">{message}</p><a href="/">返回工作台</a></main>
}

import { useState } from 'react'
import { apiClient } from '@/api/client'
import { Button } from '@/components/ui/button'
import { reviewTools, type ReviewPlanDetail, type ReviewStep, type ReviewValidation } from '@/agent/plan-review-contract'
import './task-plan-review.css'

type DraftStep = ReviewStep & { parameters: string }
const describeTool: Record<string, string> = {
  'production_brief.get':'制作 Brief 版本',
  'production_plan.get':'制作 Plan 版本',
  'production_workflow.list':'Workflow 版本',
}

export function TaskPlanReview({path, detail, revision, pending, editable, isCreator, validation, runStatus, invocations, onRefresh}:{
  path: `/api/v1/${string}`; detail: ReviewPlanDetail; revision:number; pending:boolean; editable:boolean; isCreator:boolean; validation?:ReviewValidation; runStatus?:string; invocations:Record<string,unknown>[]; onRefresh:()=>Promise<void>
}) {
  const [draft,setDraft]=useState<{goal:string;steps:DraftStep[];base:number}>()
  const [action,setAction]=useState('')
  const [failure,setFailure]=useState('')
  const [invalidRevision,setInvalidRevision]=useState<number>()
  const [pendingRevision,setPendingRevision]=useState<number>()
  const begin=()=>{
    setFailure('')
    setDraft({base:revision,goal:detail.goal,steps:detail.steps.map(step=>({...step,parameters:JSON.stringify(step.input,null,2)}))})
  }
  function updateStep(index:number, patch:Partial<DraftStep>) {
    setDraft(current=>current&&{...current,steps:current.steps.map((step,i)=>i===index?{...step,...patch}:step)})
  }
  async function submit(operation:'revise'|'validate'|'confirm',label:string) {
    setAction(label)
    setFailure('')
    try {
      const body = operation==='revise'&&draft ? {
        expectedRevision:draft.base,goal:draft.goal,
        steps:draft.steps.map(({parameters,...step},index)=>{
          try { return {...step,input:JSON.parse(parameters) as unknown} }
          catch { throw new Error(`步骤 ${index+1} 的工具参数需要有效 JSON。`) }
        }),
      } : {expectedRevision:revision}
      const result=await apiClient.post<{revision?:number}>(`${path}/${operation}`,body)
      if(operation==='validate')setInvalidRevision(undefined)
      if(operation==='revise'){setDraft(undefined);setPendingRevision(result.revision)}
      await onRefresh()
    } catch (error) {
      if(operation==='validate')setInvalidRevision(revision)
      setFailure(`${label}失败 · ${error instanceof Error?error.message:'请稍后重试。'}`)
      await onRefresh()
    } finally {setAction('')}
  }
  const stale=draft!==undefined&&draft.base!==revision
  const waiting=pendingRevision!==undefined&&revision<pendingRevision
  const invalid=invalidRevision===revision||validation?.current===false
  const ready=validation?.current===true&&!invalid
  const runLabel=({pending:'已确认 · 排队中',running:'执行中',succeeded:'执行完成',failed:'执行失败',paused:'已暂停',cancelled:'已取消'} as Record<string,string>)[runStatus??'']
  const summary=draft?'编辑中':runLabel??(invalid?'验证失败':waiting||pending&&detail.review&&!detail.review.validatedAt?'已保存待验证':
    pending&&detail.review?(ready?'验证通过待确认':'当前未复验'):pending?'待确认':'已确认')
  return <section className="task-plan-review" aria-label="任务理解与计划">
    <div className="task-plan-actions"><h3>任务理解与计划</h3><span role="status">版本 {detail.planRevision} · {summary}{detail.runtimeMode==='mock'?' · 模拟规划':''}</span></div>
    <p>修订支持明确版本的制作上下文读取。约束由工具、版本引用和步骤依赖限定，产物为结构化读取结果。</p>
    {draft?<label>任务目标<textarea maxLength={1000} value={draft.goal} disabled={!editable||!isCreator||!!action} onChange={event=>setDraft({...draft,goal:event.target.value})}/></label>:<p>目标 · {detail.goal}</p>}
    <ol>
      {(draft?.steps??detail.steps).map((step,index)=><li key={step.id}>
        {draft?<fieldset disabled={!editable||!isCreator||!!action}>
          <legend>步骤 {index+1}</legend>
          <label>名称<input maxLength={120} value={step.title} onChange={event=>updateStep(index,{title:event.target.value})}/></label>
          <label>描述<textarea maxLength={500} value={step.description??''} onChange={event=>updateStep(index,{description:event.target.value})}/></label>
          <label>工具<select value={step.tool} onChange={event=>{
            const tool=event.target.value
            updateStep(index,{tool,parameters:JSON.stringify(tool==='production_workflow.list'?{mode:'revision',definitionId:'',revision:1}:{planId:'',revision:1},null,2)})
          }}>
            {!reviewTools.some(tool=>tool===step.tool)&&<option value={step.tool}>{step.tool}（修订不可用）</option>}
            {reviewTools.map(tool=><option value={tool} key={tool}>{describeTool[tool]}</option>)}
          </select></label>
          <label>工具参数与版本引用<textarea value={draft.steps[index]!.parameters} maxLength={4000} spellCheck={false} onChange={event=>updateStep(index,{parameters:event.target.value})}/></label>
          {index>0&&<div className="task-plan-actions" role="group" aria-label={`步骤 ${index+1} 的依赖`}>{draft.steps.slice(0,index).map((prior,i)=>
            <label key={prior.id}><input type="checkbox" checked={step.dependsOn.includes(i)} onChange={event=>updateStep(index,{dependsOn:event.target.checked?[...step.dependsOn,i].sort((a,b)=>a-b):step.dependsOn.filter(value=>value!==i)})}/>依赖步骤 {i+1}</label>
          )}</div>}
          <label>预期产物说明<input maxLength={200} value={step.expectedOutput} onChange={event=>updateStep(index,{expectedOutput:event.target.value})}/></label>
          <label>完成标准<input maxLength={200} value={step.completionCriteria} onChange={event=>updateStep(index,{completionCriteria:event.target.value})}/></label>
        </fieldset>:<details><summary>{step.title} · {describeTool[step.tool]??step.tool}</summary>
          {step.description&&<p>{step.description}</p>}
          <p>依赖 · {step.dependsOn.map(i=>i+1).join('、')||'无'}</p>
          <pre>{JSON.stringify(step.input,null,2)}</pre>
          <p>预期产物 · {step.expectedOutput||'未记录'}</p>
          <p>完成标准 · {step.completionCriteria||'未记录'}</p>
        </details>}
      </li>)}
    </ol>
    {detail.review&&invocations.length>0&&<details>
      <summary>实际调用</summary>
      <ol>{invocations.flatMap(call=>{
        const input=call.input as {planRevision?:number;stepIndex?:number;parameters?:Record<string,unknown>}|undefined
        if(input?.planRevision!==detail.planRevision||typeof input.stepIndex!=='number')return []
        return [<li key={String(call.id)}>步骤 {input.stepIndex+1} · {String(call.name)} · {String(call.status)}
          <pre>{JSON.stringify(input.parameters,null,2)}</pre>
        </li>]
      })}</ol>
    </details>}
    {draft&&<p>步骤数量和顺序沿用当前计划。目标、描述和产物说明供审阅，执行约束由版本化工具参数与依赖决定。</p>}
    {stale&&<p role="alert">计划版本已变化。取消编辑后可读取最新版本。</p>}
    {pending&&validation?.current===false&&<p role="alert">{validation.message}</p>}
    {failure&&<p role="alert" className="server-error">{failure}</p>}
    <div className="task-plan-actions">
      {draft?<><Button className="ui-button" disabled={!editable||!isCreator||!!action||stale} onClick={()=>void submit('revise','保存修订')}>保存修订</Button>
        <Button variant="outline" className="ui-button" disabled={!!action} onClick={()=>{setDraft(undefined);setFailure('')}}>取消修改</Button></>:
        editable&&!waiting&&<>
          {isCreator&&<Button variant="outline" className="ui-button" disabled={!!action} onClick={begin}>编辑计划</Button>}
          {isCreator&&detail.review&&<Button variant="outline" className="ui-button" disabled={!!action} onClick={()=>void submit('validate','验证计划')}>验证计划</Button>}
          {(!detail.review||isCreator)&&<Button className="ui-button" disabled={!!action||Boolean(detail.review&&!ready)} onClick={()=>void submit('confirm','确认执行')}>确认并执行版本 {revision}</Button>}
        </>}
      {action&&<span role="status">{action}中…</span>}
    </div>
  </section>
}

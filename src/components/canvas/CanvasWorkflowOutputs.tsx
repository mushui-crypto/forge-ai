import {EmptyState} from '@/components/ui/empty-state'
import {useEffect,useState,type ReactNode} from 'react'
import {ApiClientError,apiClient} from '@/api/client'
import {Button} from '../ui/button'
import {OutputPreview} from '@/server-mode/WorkflowOutputCards'
import {OutputCardAssetDialog} from '@/server-mode/OutputCardAssetDialog'
import {CanvasTextPromotion} from '@/server-mode/CanvasTextPromotion'
import {WorkflowOutputNode,workflowOutputKind,type WorkflowOutputKind} from '@/server-mode/WorkflowOutputNode'
import type {PromotedAsset} from '@/server-mode/promotion-intent'
import {workflowOutputStatus} from '@/presentation/workflow-outputs'

type OutputSlot={
  outputId:string;dataType:string;portId?:string;itemIndex?:number;simulation?:boolean;mediaType?:string
  fileName?:string;sizeBytes?:number;width?:number;height?:number
  promotedAssetId?:string|null;promotedVersionId?:string|null;promotedVersionNumber?:number|null
}
type OutputPage={items:{nodeRunId:string;attempt?:number;slots:OutputSlot[]}[];nextCursor:string|null}
type OutputResult={slot:OutputSlot;nodeRunId:string;attempt?:number;text?:string}
type ReadState={key:string;path:string;outputs?:OutputResult[];error?:string}
type SavedOutput={target?:PromotedAsset;version?:number}
export type CanvasOutputSink={
  id:string;name?:string;source?:string;expectedKind?:WorkflowOutputKind;outputId:string|null
  runtimeStatus:{state:string;label:string};projectionStatus?:string;actions?:ReactNode
}
export type CanvasDeclaredOutput={
  nodeId:string;portId:string;name:string;source:string;dataType:string;nodeRunId?:string;attempt?:number;state?:string
}

const slotKey=(nodeRunId:string,portId:string,dataType:string,attempt?:number)=>JSON.stringify([nodeRunId,portId,dataType,attempt])

function formatOutputSize(size:number){
  if(size<1024)return `${size} B`
  if(size<1024*1024)return `${(size/1024).toFixed(1)} KB`
  return `${(size/(1024*1024)).toFixed(1)} MB`
}

export function CanvasWorkflowOutputs({
  projectId,actorId,runId,nodeRunIds,sourceNames,workflowName,finishedAt,canPromote,onOpenAsset,onRerun,rerunDisabled,image=false,sinks,declared,feedback,
}:{
  projectId:string;actorId:string;runId?:string;nodeRunIds?:string;sourceNames?:ReadonlyMap<string,string>
  workflowName:string;finishedAt?:string;canPromote:boolean;image?:boolean;sinks?:CanvasOutputSink[];declared?:CanvasDeclaredOutput[]
  feedback?:ReactNode;onOpenAsset?:(target:PromotedAsset)=>void;onRerun?:(opener:HTMLElement)=>void;rerunDisabled?:boolean
}){
  const [loaded,setLoaded]=useState<ReadState>()
  const [readAttempt,setReadAttempt]=useState(0)
  const [promoted,setPromoted]=useState<Record<string,SavedOutput>>({})
  const label=declared?'Workflow 输出':sinks?'Canvas Output 状态':image?'图片结果':'文本结果'
  const outputIds=[...new Set(sinks?.flatMap(item=>item.outputId?[item.outputId]:[])??[])]
  const explicitIds=outputIds.slice().sort().join(',')
  const dataType=image||sinks?'material.image@1':'text@1'
  const declaredSlots=JSON.stringify(declared?.flatMap(port=>port.state==='succeeded'&&port.nodeRunId
    ?[slotKey(port.nodeRunId,port.portId,port.dataType,port.attempt)]:[]).sort()??[])
  const projectPath=`/api/v1/projects/${encodeURIComponent(projectId)}` as const
  const path=runId?`${projectPath}/workflows/executions/${encodeURIComponent(runId)}/outputs` as const:null
  const readKey=JSON.stringify([path,nodeRunIds,explicitIds,declaredSlots,readAttempt,dataType])
  const state=loaded?.key===readKey?loaded:null
  const shouldRead=!!path&&!!(nodeRunIds||explicitIds||declaredSlots!=='[]')

  useEffect(()=>{
    if(!path||!shouldRead)return
    const abort=new AbortController()
    const outputRoot=path
    const nodes=new Set(nodeRunIds?.split(','))
    const expected=new Set(explicitIds?explicitIds.split(','):[])
    const selected=new Set<string>(JSON.parse(declaredSlots) as string[])
    async function load(){
      const results=new Map<string,OutputResult>()
      const seen=new Set<string>()
      let cursor:string|null=null
      do{
        const page:OutputPage=await apiClient.get<OutputPage>(cursor?`${outputRoot}?cursor=${encodeURIComponent(cursor)}`:outputRoot,abort.signal)
        for(const row of page.items){
          for(const slot of row.slots){
            const selectedPort=slot.portId!==undefined&&selected.has(slotKey(row.nodeRunId,slot.portId,slot.dataType,row.attempt))
            const legacyOutput=slot.dataType===dataType&&(expected.size?expected.has(slot.outputId):nodes.has(row.nodeRunId))
            if(!selectedPort&&!legacyOutput)continue
            results.set(slot.outputId,{slot,nodeRunId:row.nodeRunId,attempt:row.attempt})
          }
        }
        cursor=page.nextCursor
        if(cursor){
          if(seen.has(cursor))throw Error('Repeated output cursor')
          seen.add(cursor)
        }
      }while(cursor&&(!expected.size||results.size<expected.size))
      if(selected.size||dataType!=='text@1')return [...results.values()]
      return Promise.all([...results.values()].map(async result=>{
        const id=result.slot.outputId
        const content=await apiClient.get<{outputId:string;value:unknown}>(`${outputRoot}/${encodeURIComponent(id)}/content`,abort.signal)
        if(content.outputId!==id||typeof content.value!=='string')throw Error('Invalid Text Output')
        return {...result,text:content.value}
      }))
    }
    void load().then(outputs=>{
      if(!abort.signal.aborted)setLoaded({key:readKey,path:outputRoot,outputs})
    }).catch(error=>{
      if(!abort.signal.aborted){
        const denied=error instanceof ApiClientError&&[401,403,404].includes(error.status)
        setLoaded(previous=>({key:readKey,path:outputRoot,outputs:!denied&&previous?.path===outputRoot?previous.outputs:undefined,
          error:denied?'输出不可用，请检查项目权限。':'读取输出失败。'}))
      }
    })
    return ()=>abort.abort()
  },[path,nodeRunIds,explicitIds,declaredSlots,readKey,shouldRead,dataType])

  const results=declared&&loaded?.path===path?loaded.outputs:state?.outputs
  const outputById=new Map(results?.map(result=>[result.slot.outputId,result]))
  const numbered=sinks?sinks.length>1:outputById.size>1
  const more=onRerun&&<details className="workflow-output-more">
    <summary>更多操作</summary>
    <Button type="button" size="sm" variant="ghost" disabled={rerunDisabled} onClick={event=>onRerun(event.currentTarget)}>重新执行</Button>
  </details>

  function outputItem(result:OutputResult|undefined,index:number,previewLabel:string,projectionId?:string){
    const slot=result?.slot
    const outputId=slot?.outputId??projectionId
    const outputPath=path&&outputId?`${path}/${encodeURIComponent(outputId)}` as const:undefined
    const resultKind=workflowOutputKind(slot?.dataType)
    const saved=outputId?promoted[outputId]:undefined
    const target=saved?.target??(slot?.promotedAssetId&&slot.promotedVersionId
      ?{assetId:slot.promotedAssetId,versionId:slot.promotedVersionId}:undefined)
    const version=saved?.version??slot?.promotedVersionNumber
    const size=typeof slot?.sizeBytes==='number'?formatOutputSize(slot.sizeBytes):undefined
    const dimensions=slot?.width&&slot.height?`${slot.width} × ${slot.height}`:undefined
    const saveAsset=outputPath&&outputId&&(saved||slot?.promotedAssetId
      ? <><span role="status">已保存为资产{version?` · v${version}`:''}</span>
          {target&&onOpenAsset&&<Button type="button" variant="outline" size="sm" onClick={()=>onOpenAsset(target)}>查看资产</Button>}</>
      : canPromote&&resultKind==='Image'
        ? <OutputCardAssetDialog path={`${outputPath}/promote`} projectPath={projectPath} userId={actorId}
            outputId={outputId} image disabled={false}
            onSaved={(version,target)=>setPromoted(current=>({...current,[outputId]:{version,target}}))}/>
        : canPromote&&resultKind==='Text'&&onOpenAsset&&runId&&finishedAt&&
          <CanvasTextPromotion projectId={projectId} actorId={actorId} runId={runId} outputId={outputId}
            workflowName={workflowName} finishedAt={finishedAt} onOpenAsset={onOpenAsset}/>)

    const preview=<>
      {slot?.simulation&&<span className="workflow-output-source">Fixture</span>}
      {outputPath&&outputId&&<ul className="output-card-items canvas-output-preview-list">
        <OutputPreview item={{executionId:runId??null,outputId,mediaType:slot?.mediaType,dataType:slot?.dataType}}
          path={`${outputPath}/content`} index={index} label={previewLabel}
          triggerLabel={projectionId?`查看${previewLabel}`:undefined} text={result?.text}
          thumbnail={result?.text===undefined?undefined:<span className="execution-text-output">{result.text||'空文本'}</span>}/>
      </ul>}
      {(slot?.fileName||size||dimensions)&&<div className="workflow-output-file">
        {slot?.fileName&&<strong title={slot.fileName}>{slot.fileName}</strong>}
        {(size||dimensions)&&<small>{[size,dimensions].filter(Boolean).join(' · ')}</small>}
      </div>}
    </>
    return {preview,saveAsset}
  }

  function outputCard(key:string,name:string|undefined,source:string|undefined,result:OutputResult|undefined,index:number,sink?:CanvasOutputSink){
    const kind=sink?sink.expectedKind:workflowOutputKind(result?.slot.dataType)
    const runtime=sink?.runtimeStatus??{state:'succeeded',label:'已生成'}
    const outputId=result?.slot.outputId??sink?.outputId
    const previewLabel=sink&&(sinks?.length??0)>1?(outputIds.length===1?'共享生成结果':`生成结果 ${outputIds.indexOf(outputId??'')+1}`):name||`生成结果 ${index+1}`
    const {preview,saveAsset}=outputItem(result,index,previewLabel,sink?.outputId??undefined)
    return <WorkflowOutputNode key={key} name={name} index={numbered?index:undefined} kind={kind} showPort={Boolean(sink)}
      status={<span className={`run-status run-${runtime.state}`}>{runtime.label}</span>}
      actions={(saveAsset||more||sink?.actions)&&<>{saveAsset}{sink?.actions}{more}</>}>
      {source&&<span className="workflow-output-source">来自 {source}</span>}
      {preview}
      {sink?.projectionStatus&&<p role="status">{sink.projectionStatus}</p>}
    </WorkflowOutputNode>
  }

  return <section className="canvas-workflow-outputs" aria-label={label}>
    {declared&&<h4>{label}</h4>}
    {shouldRead&&(!state?<p role="status">正在读取输出…</p>:state.error&&<>
      <p className="execution-error" role="alert">{state.error}</p>
      <Button type="button" onClick={()=>setReadAttempt(value=>value+1)}>重新读取输出</Button>
    </>)}
    {declared?(declared.length?declared.map((output,index)=>{
      const results=output.state==='succeeded'?[...outputById.values()].filter(({slot,nodeRunId,attempt})=>
        nodeRunId===output.nodeRunId&&slot.portId===output.portId&&slot.dataType===output.dataType&&attempt===output.attempt)
        .sort((a,b)=>(a.slot.itemIndex??0)-(b.slot.itemIndex??0)):[]
      const runtime=workflowOutputStatus(true,output.state,undefined,results.length>0)
      return <WorkflowOutputNode key={JSON.stringify([output.nodeId,output.portId])} name={output.name}
        index={declared.length>1?index:undefined} kind={workflowOutputKind(output.dataType)} showPort={false}
        status={<span className={`run-status run-${runtime.state}`}>{runtime.label}</span>}>
        <span className="workflow-output-source">来自 {output.source}</span>
        {results.map((result,itemIndex)=>{
          const previewLabel=results.length>1?`${output.name} · ${itemIndex+1}`:output.name
          const {preview,saveAsset}=outputItem(result,itemIndex,previewLabel)
          return <div className="workflow-declared-output-item" key={result.slot.outputId}>{preview}{saveAsset}</div>
        })}
      </WorkflowOutputNode>
    }):<EmptyState compact title="未设置 Workflow 输出"/>):sinks?sinks.map((sink,index)=>outputCard(sink.id,sink.name,sink.source,
      sink.outputId?outputById.get(sink.outputId):undefined,index,sink)):
      state?.outputs&&!state.error&&(state.outputs.length?state.outputs.map((result,index)=>outputCard(
        result.slot.outputId,undefined,sourceNames?.get(result.nodeRunId),result,index,
      )):<EmptyState compact title={`暂无已提交的${label}`}/>)}
    {declared&&declared.length>0&&more}
    {feedback}
  </section>
}

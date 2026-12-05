import {useEffect,useState} from 'react'
import {apiClient} from '@/api/client'
import type {RunDetail} from '@/services/workflow/canvas-execution'

type OutputPage = {
  items:{nodeRunId:string;slots:{outputId:string;dataType:string}[]}[]
  nextCursor:string|null
}

export function useWorkflowImagePreviews(projectId:string,run:RunDetail|null|undefined){
  const imageNodes=new Set(run?.definition?.nodes.filter(node=>node.type==='ai.image.generate@1').map(node=>node.id))
  const nodeRunIds=run?.nodes.filter(node=>node.status==='succeeded'&&imageNodes.has(node.nodeId))
    .map(node=>node.id).sort().join(',')??''
  const runId=run?.execution.id
  const [state,setState]=useState<{projectId:string;runId:string;images:Record<string,{src:string;aspect:number}>}>()

  useEffect(()=>{
    if(!runId||!nodeRunIds)return
    const controller=new AbortController()
    const {signal}=controller
    const selected=new Set(nodeRunIds.split(','))
    const path=`/api/v1/projects/${encodeURIComponent(projectId)}/workflows/executions/${encodeURIComponent(runId)}/outputs` as const

    async function load(){
      let cursor:string|null=null
      const outputs=new Map<string,string>()
      do{
        const page:OutputPage=await apiClient.get<OutputPage>(cursor?`${path}?cursor=${encodeURIComponent(cursor)}`:path,signal)
        for(const {nodeRunId,slots} of page.items){
          if(!selected.has(nodeRunId)||outputs.has(nodeRunId))continue
          const slot=slots.find(item=>item.dataType==='material.image@1')
          if(slot)outputs.set(nodeRunId,slot.outputId)
        }
        cursor=page.nextCursor
      }while(cursor&&outputs.size<selected.size)
      const previews=await Promise.allSettled([...outputs].map(async ([nodeRunId,outputId])=>{
        // Canvas uses the image at arbitrary zoom levels, so a thumbnail will
        // become visibly soft as soon as the object is enlarged. Keep the
        // preview endpoint for list/card surfaces only and fetch the verified
        // original bytes here.
        const data=await apiClient.get<{content?:string;mediaType:string}>(`${path}/${encodeURIComponent(outputId)}/content`,signal)
        if(!data.content||!data.mediaType.startsWith('image/'))throw Error('图片内容不可用')
        const image=new Image()
        image.src=`data:${data.mediaType};base64,${data.content}`
        await image.decode()
        return [nodeRunId,{src:image.src,aspect:image.naturalWidth/image.naturalHeight}] as const
      }))
      if(signal.aborted||!runId)return
      const images=Object.fromEntries(previews.flatMap(result=>result.status==='fulfilled'?[result.value]:[]))
      setState(previous=>({projectId,runId,images:{
        ...(previous?.projectId===projectId&&previous.runId===runId?previous.images:{}),...images,
      }}))
    }

    void load().catch(()=>{})
    return ()=>controller.abort()
  },[projectId,runId,nodeRunIds])

  return state?.projectId===projectId&&state.runId===runId?state.images:undefined
}

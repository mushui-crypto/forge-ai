import { actionGuidance, suggestedActionsSchema } from './director-plan.ts'
import { readSuggestedActions } from '../../../../src/agent/suggested-actions.ts'

export function fallbackDeliverySuggestedActions(counts:DeliveryCounts,deliveries:{name:string|null}[],assets:{versions:number;candidates:number},skillLabel?:string){
  const subject=deliveries[0]?.name?.slice(0,80)
  if(counts.candidates||assets.candidates)return [{label:'比较候选',prompt:'列出这些候选的比较标准和取舍。'},{label:'制定验收清单',prompt:'针对这些候选结果列出验收清单。'}]
  if(counts.image||assets.versions)return [{label:'生成配色变体',prompt:`基于「${subject??'当前图片'}」生成一个冷色调变体，保留构图。`},{label:'拟定验收要点',prompt:`列出「${subject??'当前图片'}」用于项目时应核对的视觉要点。`}]
  if(counts.text)return [{label:'提取任务清单',prompt:`把「${subject??'画布文本'}」中的建议整理为可执行任务。`},{label:'检查遗漏',prompt:'检查这份文本还有哪些未定义的约束和验收条件。'}]
  if(skillLabel)return [{label:'拟定验收要点',prompt:`列出「${skillLabel}」结果的验收要点。`},{label:'讨论调整方向',prompt:`为「${skillLabel}」结果提出可选的调整方向。`}]
  return [{label:'拆解实施步骤',prompt:'根据上一条回复，列出具体实施步骤和每步的验收条件。'},{label:'分析关键取舍',prompt:'针对上一条回复的方案，比较主要取舍并给出推荐。'}]
}

// Only structured, verified counts can influence the user-facing execution receipt.
export type DeliveryCounts={image:number;text:number;candidates:number}
export const deliverySummarySchema={type:'object',additionalProperties:false,required:['image','text','candidates','next','suggestedActions'],
  properties:{image:{type:'integer'},text:{type:'integer'},candidates:{type:'integer'},
    suggestedActions:suggestedActionsSchema,next:{type:'string',enum:['review','compare','none']}}}
export const deliverySummaryPrompt='Read the verified counts in the context. Return those exact counts. Suggest review for saved outputs, compare for pending image candidates, or none. Never count a candidate as a committed output. '+actionGuidance
export function validateDeliverySummary(result:Record<string,unknown>,counts:DeliveryCounts){
  if(Object.keys(result).some(k=>!deliverySummarySchema.required.includes(k))||result.image!==counts.image||result.text!==counts.text||result.candidates!==counts.candidates||
    (result.next!=='none'&&result.next!=='review'&&result.next!=='compare')||
    result.next==='review'&&!counts.image&&!counts.text||result.next==='compare'&&!counts.candidates)
    throw new Error('DIRECTOR_DELIVERY_CONFLICT')
  return {next:result.next as 'review'|'compare'|'none',suggestedActions:readSuggestedActions(result.suggestedActions)}
}
export function renderDeliverySummary(counts:DeliveryCounts,next?:'review'|'compare'|'none',assets?:{versions:number;candidates:number},skillLabel?:string){
  const saved=[counts.image? `${counts.image} 个图片产物`:'',counts.text?`${counts.text} 个文本产物`:'',assets?.versions?`${assets.versions} 个资产版本`:''].filter(Boolean)
  return [
    saved.length?`已保存${saved.join('、')}。`:'',
    counts.candidates?`有 ${counts.candidates} 张图片候选等待选择。`:'',
    assets?.candidates?`有 ${assets.candidates} 个资产候选版本。`:'',
    !saved.length&&!counts.candidates&&!assets?.candidates?(skillLabel?`已完成「${skillLabel}」。`:'当前没有可核实的画布产物。'):'',
    next==='review'?'可以在下方打开已保存的结果。':next==='compare'?'可以先比较候选，再选定要保留的结果。':'',
  ].filter(Boolean).join('\n\n')
}

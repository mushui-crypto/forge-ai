// Only structured, verified counts can influence the user-facing execution receipt.
export type DeliveryCounts={image:number;text:number;candidates:number}
export const deliverySummarySchema={type:'object',additionalProperties:false,required:['image','text','candidates','next'],
  properties:{image:{type:'integer'},text:{type:'integer'},candidates:{type:'integer'},
    next:{type:'string',enum:['review','compare','none']}}}
export const deliverySummaryPrompt='Read the verified counts in the context. Return those exact counts. Suggest review for saved outputs, compare for pending image candidates, or none. Never count a candidate as a committed output.'
export function validateDeliverySummary(result:Record<string,unknown>,counts:DeliveryCounts):'review'|'compare'|'none'{
  if(Object.keys(result).length!==4||result.image!==counts.image||result.text!==counts.text||result.candidates!==counts.candidates||
    (result.next!=='none'&&result.next!=='review'&&result.next!=='compare')||
    result.next==='review'&&!counts.image&&!counts.text||result.next==='compare'&&!counts.candidates)
    throw new Error('DIRECTOR_DELIVERY_CONFLICT')
  return result.next
}
export function renderDeliverySummary(counts:DeliveryCounts,next?:'review'|'compare'|'none',assets?:{versions:number;candidates:number}){
  const saved=[counts.image? `${counts.image} 个图片产物`:'',counts.text?`${counts.text} 个文本产物`:'',assets?.versions?`${assets.versions} 个资产版本`:''].filter(Boolean)
  return [
    saved.length?`已保存${saved.join('、')}。`:'',
    counts.candidates?`有 ${counts.candidates} 张图片候选等待选择。`:'',
    assets?.candidates?`有 ${assets.candidates} 个资产候选版本。`:'',
    !saved.length&&!counts.candidates&&!assets?.candidates?'当前没有可核实的画布产物。':'',
    next==='review'?'可以在下方打开已保存的结果。':next==='compare'?'可以先比较候选，再选定要保留的结果。':'',
  ].filter(Boolean).join('\n\n')
}

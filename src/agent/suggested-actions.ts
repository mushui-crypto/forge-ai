export type DirectorSuggestedAction = { label: string; prompt: string }

export function fallbackReplySuggestedActions(content:string,kind:string,hasImage=false):DirectorSuggestedAction[]{
  const english=/[a-z]/i.test(content)&&!/[\u3400-\u9fff]/u.test(content)
  if(kind==='clarification')return english?
    [{label:'List required details',prompt:'List the information you need to resolve your question, with one example.'},{label:'Compare options',prompt:'Give two concrete answers to your clarification question and explain when to choose each.'}]:
    [{label:'列出所需信息',prompt:'请列出回答这个问题需要我补充的信息，并给一个示例。'},{label:'提供可选方案',prompt:'针对你刚才的澄清问题，请给出两个具体选项和适用条件。'}]
  if(hasImage)return english?
    [{label:'Try a cooler palette',prompt:'Generate a cooler color variation of the attached image, preserving its composition.'},{label:'Define review criteria',prompt:'List visual acceptance criteria for using the attached image in this project.'}]:
    [{label:'生成配色变体',prompt:'基于引用图片生成一个冷色调变体，保留构图。'},{label:'拟定验收要点',prompt:'列出引用图片用于项目时应核对的视觉要点。'}]
  return english?
    [{label:'Prioritize next steps',prompt:'Turn the recommendations in your last reply into a prioritized action list.'},{label:'Check prerequisites',prompt:'Identify prerequisites and acceptance criteria for the approach in your last reply.'}]:
    [{label:'提炼行动清单',prompt:'把上一条回复的建议整理为按优先级排列的行动清单。'},{label:'核对执行条件',prompt:'列出实施上一条回复中的方案需要满足的前提和验收标准。'}]
}

export function readSuggestedActions(value: unknown): DirectorSuggestedAction[] | undefined {
  if (!Array.isArray(value) || value.length < 2 || value.length > 3) return
  const actions: DirectorSuggestedAction[] = []
  for (const entry of value) {
    if (typeof entry?.label !== 'string' || typeof entry.prompt !== 'string') return
    const label = entry.label.trim(), prompt = entry.prompt.trim()
    if (label.length < 2 || label.length > 40 || prompt.length < 2 || prompt.length > 500 ||
        actions.some(action => action.label === label || action.prompt === prompt)) return
    actions.push({label, prompt})
  }
  return actions
}

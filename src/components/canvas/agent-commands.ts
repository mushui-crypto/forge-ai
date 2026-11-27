export type GenerationType = 'image' | 'text'
export type AgentModels = Record<GenerationType, string | null>

export type AgentCommand = {
 id: string
 label: string
 description: string
 kind: 'tool' | 'settings'
 generationType?: GenerationType
 available: (models: AgentModels) => boolean
}

export const agentCommands: readonly AgentCommand[] = [
 {id:'image',label:'创建图片',description:'生成或基于参考图编辑画布图片',kind:'tool',generationType:'image',available:models=>Boolean(models.text&&models.image)},
 {id:'text',label:'文本创作',description:'用文字创作和编辑内容',kind:'tool',generationType:'text',available:models=>Boolean(models.text)},
 {id:'model',label:'模型设置',description:'选择本次任务使用的模型',kind:'settings',available:models=>Boolean(models.text)},
]

export function findAgentCommandQuery(value:string,start:number,end:number){
 if(start!==end)return null
 const match=/^([ \t]*)\/([\p{L}\p{N}_-]*)/u.exec(value)
 if(!match||start!==match[0].length||value[start]&&!/\s/.test(value[start]))return null
 return {start:match[1]!.length,end:start,query:match[2]!.toLowerCase()}
}

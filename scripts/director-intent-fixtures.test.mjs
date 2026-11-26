import test from 'node:test'
import assert from 'node:assert/strict'
import {
  decodeDirectorPlanResponse, directorChatImageRestriction, directorDecision, routeDirectorConversation,
} from '../server/src/modules/agent-runtime/director-plan.ts'

const canvas = 'design-canvas'
const read = {title:'读取上下文',tool:'project_context.get',input:'{}',dependsOn:[],expectedOutput:'上下文',completionCriteria:'读取成功'}
const write = {
  image: {tool:'canvas_object.generate_image',input:{documentId:canvas,name:'盾牌',prompt:'废土盾牌设计'}},
  text: {tool:'canvas_object.create_text',input:{documentId:canvas,text:'探索节奏：侦察、取舍、撤离。',x:0,y:0,width:320,height:120}},
}
const steps = kind => kind ? [read,{...write[kind],input:JSON.stringify(write[kind].input),title:'写入结果',dependsOn:[0],expectedOutput:'画布对象',completionCriteria:'验证保存'}] : []

// These cases replay a fixed planner result, with deliberately inconsistent plans for guard coverage.
// They are reusable prompts/contexts for a later real-model evaluation, not inference accuracy claims.
const cases = [
  {name:'策划转换遇到错误图像分类',prompt:'将引用的完整策划转换为制作画布。',intent:'image_generation',tool:'image',expected:'clarify'},
  {name:'创建规划遇到错误混合分类',prompt:'为动作游戏建立制作画布。',intent:'mixed',tool:'image',expected:'clarify'},
  {name:'普通问答',prompt:'新手引导一般持续多久？',intent:'answer',expected:'reply'},
  {name:'设计讨论',prompt:'盾反的手感怎么做得更有反馈？',intent:'discussion',expected:'reply'},
  {name:'长篇设计方案',prompt:'在聊天里完整写一份废土生存玩法设计。',intent:'design',expected:'reply'},
  {name:'拦截计划误写方案',prompt:'在聊天里写方案即可。',intent:'design',tool:'text',expected:'clarify'},
  {name:'项目规划',prompt:'分析一个三人团队怎样分三周完成试玩切片。',intent:'planning',expected:'reply'},
  {name:'图片生成',prompt:'把这个轮廓出成一张废土盾牌概念图。',intent:'image_generation',tool:'image',expected:'execute'},
  {name:'图片编辑',prompt:'保留这张参考图的构图，换成蓝色金属。',intent:'image_edit',tool:'image',reference:true,expected:'execute'},
  {name:'缺失编辑参考',prompt:'这张参考里把红色改成蓝色。',intent:'image_edit',tool:'image',expected:'clarify',reason:'INPUT_REQUIRED'},
  {name:'图片内容分析',prompt:'看看这张图的材质和轮廓，指出可以改进的地方。',intent:'image_analysis',tool:'image',expected:'reply',reason:'CAPABILITY_UNAVAILABLE'},
  {name:'组合任务',prompt:'出一张盾牌图，同时在聊天里说明玩法定位。',intent:'mixed',tool:'image',expected:'execute'},
  {name:'明确暂缓',prompt:'暂不生成图片，先确定剪影。',intent:'discussion',tool:'image',generationType:'image',expected:'clarify'},
  {name:'上一轮图，本轮讨论',prompt:'上一张的剪影为什么会让玩家想到坦克？',context:'上一轮有一张盾牌图',intent:'discussion',expected:'reply'},
  {name:'指代已选画布文本',prompt:'这段为什么强调撤离？',context:'选中 Canvas 对象，内容为探索节奏：侦察、取舍、撤离。',intent:'discussion',expected:'reply'},
  {name:'意图不明确',prompt:'处理一下这个。',intent:'clarification',mode:'clarify',expected:'clarify',reason:'CLARIFY_INTENT'},
  {name:'请求未注册能力',prompt:'交付一个可旋转的 3D 模型。',intent:'unsupported',tool:'image',expected:'reply',reason:'CAPABILITY_UNAVAILABLE'},
  {name:'图片能力不可用',prompt:'替我画张盾牌图。',intent:'image_generation',tool:'image',available:false,expected:'clarify',reason:'CAPABILITY_UNAVAILABLE'},
  {name:'明确要求画布文本',prompt:'把探索案写成画布文本对象。',intent:'canvas_text',tool:'text',expected:'execute'},
]

for (const sample of cases) test(`固定意图回放 · ${sample.name}`,()=>{
  const wire={
    answerMode:sample.mode??(sample.tool?'execute':'reply'),answerText:sample.context??'按当前任务继续。',
    contextUpdate:{description:null,visualStyle:null,constraints:null},intent:sample.intent,steps:steps(sample.tool),
  }
  const plan=directorDecision(decodeDirectorPlanResponse(wire),canvas)
  const routed=routeDirectorConversation(plan,{
    request:sample.prompt,hasReference:sample.reference??false,
    imageRestriction:directorChatImageRestriction(sample.prompt,sample.generationType,sample.available??true),
  })
  assert.equal(routed.mode,sample.expected)
  assert.equal(routed.intent,sample.intent)
  if(sample.reason)assert.equal(routed.routeReason,sample.reason)
  assert.deepEqual(routed.steps.map(step=>step.tool),sample.expected==='execute'?steps(sample.tool).map(step=>step.tool):[])
})

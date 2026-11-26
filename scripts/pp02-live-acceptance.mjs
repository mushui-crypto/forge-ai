// Explicit opt-in. Test DB isolated by executionFixture, text-only provider on the actual Director worker.
import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import {executionFixture} from './lib/p09-c02-03-fixture.mjs'
import {IdentityService} from '../server/src/modules/identity/service.ts'
import {ServerAgentRunner} from '../server/src/modules/agent-runtime/runner.ts'
import {TokenBoxAdapter} from '../server/src/modules/agent-runtime/tokenbox-adapter.ts'

assert.equal(process.env.FORGE_PP02_LIVE,'true')
const f=await executionFixture()
try{
  const owner=f.actors.owner
  const canvas=(await f.call(owner,f.root+'/canvases','POST',{})).data
  const calls=[],samples=[]
  class TextOnly extends TokenBoxAdapter {
    get availableModels(){return {...super.availableModels,image:null}}
    image(){throw Error('Image dispatch outside acceptance scope')}
    async structuredStreaming(input){
      assert.ok(['director.plan','director.content'].includes(input.source))
      calls.push({source:input.source})
      const response=await super.structuredStreaming(input)
      Object.assign(calls.at(-1),{model:response.usage.modelId,tokens:response.usage.totalTokens})
      return response
    }
  }
  const runner=new ServerAgentRunner(f.pool,new IdentityService(f.pool,{environment:'test',sessionTtlSeconds:3600,sessionIdleSeconds:1800}),
    {environment:'test',provider:new TextOnly(),tools:{canStoreGeneratedAsset:false,execute(){throw Error('No production tools allowed during acceptance')}}})
  async function turn(prompt,thread,quote){
    const route=f.root+'/conversations'
    const response=await f.call(owner,route+(thread?'/'+thread+'/messages':''),'POST',{canvasId:canvas.id,prompt,quotedReplyId:quote})
    assert.equal(response.status,202,JSON.stringify(response.error))
    await runner.runOnce(f.projectId)
    const detail=(await f.call(owner,route+'/'+response.data.conversationId)).data
    const run=detail.runs.find(r=>r.id===response.data.runId)
    assert.equal(run.jobState,'completed',JSON.stringify({state:run.jobState,error:run.error,diagnostics:(await f.pool.query("SELECT status,payload->>'name' name,payload->'diagnostic' diagnostic FROM agent_invocations WHERE task_run_id=$1",[run.id])).rows}))
    return {id:response.data.conversationId,reply:detail.messages.at(-1)}
  }
  const plans=async()=>(await f.call(owner,f.root+'/production-plans/canvas/'+canvas.id)).data.plans
  async function capture(id,before){
    const all=await plans()
    assert.equal(all.length,before+1)
    const plan=all.at(-1)
    samples.push({id,title:plan.title,goal:plan.draft.board.goal,groups:plan.draft.board.groups.map(g=>({title:g.title,tasks:plan.draft.tasks.filter(t=>t.groupId===g.id).map(t=>({title:t.title,instructions:t.instructions,completionCriteria:t.completionCriteria}))}))})
    await writeFile('docs/architecture/pp-02/live-results.json',JSON.stringify({calls,samples},null,2)+'\n')
  }
  const editOnly=process.env.FORGE_PP02_EDIT_ONLY==='true'
  if(editOnly){
    const sample=JSON.parse(await readFile('docs/architecture/pp-01/cases.json','utf8')).A
    const route=f.root+'/production-plans/canvas/'+canvas.id
    const created=await f.call(owner,route,'POST',{action:'create',source:'《魂契》测试用制作简案',plan:sample})
    assert.ok(created.status<300)
    const [before]=await plans()
    const task=before.draft.tasks[0]
    const criteria='面向左右两个方向时均可辨识武器轮廓。'
    await turn('修改现有制作规划《魂契》，仅将任务「'+task.title+'」的完成条件替换为「'+criteria+'」，其余内容保持原样。')
    const [after]=await plans()
    assert.equal(after.id,before.id)
    assert.deepEqual(after.draft.board,before.draft.board)
    assert.deepEqual(after.draft.tasks,before.draft.tasks.map(t=>t.id===task.id?{...t,completionCriteria:criteria}:t))
    await writeFile('docs/architecture/pp-02/live-edit.json',JSON.stringify({title:task.title,before:task.completionCriteria,after:criteria,unchangedTasks:before.draft.tasks.length-1,calls},null,2)+'\n')
  }
  const requested=editOnly?'':'ABC'
  for(const id of requested){
    const before=(await plans()).length
    if(id==='A')await turn('为《魂契》这款 2D 横版动作 RPG 直接建立制作画布，涵盖战士、角色动作、武器、技能、场景、战斗及运行测试。阶段按玩法拆解，约 6 至 10 个可验收任务。只建规划。')
    if(id==='B'){
      const text=await turn('在聊天里写一份完整的 Roguelike 卡牌游戏策划案，包含卡组构筑、攻击卡、防御卡、敌人、回合系统、卡牌界面及数值平衡。暂时不写画布。')
      assert.equal((await plans()).length,before)
      assert.ok(text.reply.artifact&&text.reply.content.length>200)
      await turn('将引用的完整策划转换为制作画布。',text.id,text.reply.id)
    }
    if(id==='C')await turn('把以下已有游戏简案拆到制作画布。海湾工坊是一款小型模拟经营游戏，玩家在地图上布置工坊和仓库，以建筑布局组织原料生产与加工，出售成品支付维护费；经营界面应能定位停产和亏损原因。制作阶段需覆盖地图、建筑、资源生产、经济循环、经营界面及系统测试。只建规划。')
    await capture(id,before)
  }
  assert.equal(Number((await f.pool.query('SELECT count(*) FROM workflow_executions')).rows[0].count),0)
}finally{await f.close()}

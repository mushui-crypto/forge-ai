import {ServerModeService} from '../server/src/modules/server-mode/service.ts'
import {withTransaction,createPostgresRepositories} from '../server/src/persistence/postgres.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {readFile} from 'node:fs/promises'
import {executionFixture} from './lib/p09-c02-03-fixture.mjs'
import {openChrome} from './lib/workflow-fixture-chrome.mjs'
import {ServerAgentRunner} from '../server/src/modules/agent-runtime/runner.ts'
import {IdentityService} from '../server/src/modules/identity/service.ts'
import {createForgeServer} from '../server/src/index.ts'

test('PP-02 scoped Director, three game briefs, Artifact conversion, editable drafts and recovery', {timeout:120000}, async t=>{
  const f=await executionFixture()
  t.after(f.close)
  const owner=f.actors.owner
  const cases=JSON.parse(await readFile(new URL('../docs/architecture/pp-01/cases.json',import.meta.url),'utf8'))
  const canvas=(await f.call(owner,f.root+'/canvases','POST',{})).data
  const base=f.root+'/production-plans',path=base+'/canvas/'+canvas.id
  const read=async()=>(await f.call(owner,path)).data.plans
  const config={environment:'test',corsOrigins:new Set(),maxBodyBytes:262144,apiOnly:false,sessionTtlSeconds:3600,sessionIdleSeconds:1800,registrationEnabled:true,loginFailureLimit:5,loginFailureWindowSeconds:60}
  const identity=new IdentityService(f.pool,config)
  let bodies=[],seenContexts=[],seenPrompts=[]
  const provider={async structuredStreaming(input){
    assert.ok(bodies.length,'unexpected model dispatch')
    seenContexts.push(input.context)
    seenPrompts.push(input.prompt)
    await input.beforeDispatch?.()
    return {result:bodies.shift(),requestId:'fixture',usage:{modelId:'fixture',inputTokens:0,outputTokens:0,totalTokens:0}}
  }}
  const worker=new ServerAgentRunner(f.pool,identity,{environment:'test',provider})
  async function turn(prompt,intent,options={}){
    const {command,productionSource,reply='收到。',artifact,conversationId,quotedReplyId}=options
    bodies=[{mode:'reply',intent,message:reply,steps:[],artifact},...(command?[command]:[])]
    const response=await f.call(owner,f.root+'/conversations'+(conversationId?'/'+conversationId+'/messages':''),'POST',{canvasId:canvas.id,prompt,quotedReplyId,productionSource})
    assert.equal(response.status,202,JSON.stringify(response.error))
    await worker.runOnce(f.projectId)
    const detail=(await f.call(owner,f.root+'/conversations/'+response.data.conversationId)).data
    assert.equal(detail.runs.find(r=>r.id===response.data.runId)?.jobState,'completed',JSON.stringify(detail.runs))
    assert.equal(bodies.length,0)
    return {conversationId:response.data.conversationId,message:detail.messages.at(-1)}
  }
  await turn('讨论一下动作 RPG 的打击感。','discussion')
  assert.equal((await read()).length,0)
  await turn('为 2D 横版动作 RPG《魂契》建立制作画布。','production_canvas_create',{command:cases.A})
  const original=(await read())[0]
  assert.equal(original.draft.tasks.length,6)
  const long='卡组构筑、攻击卡、防御卡和回合系统。\n'.repeat(800)+'尾段验收：固定种子平衡回放。'
  const artifact=await turn('写完整的 Roguelike 卡牌游戏制作规划。','design',{reply:long,artifact:{type:'design',title:'牌组与遭遇',summary:'单局构筑规划'}})
  assert.equal((await read()).length,1)
  await turn('将引用的完整策划转换为制作画布。','production_canvas_create',{conversationId:artifact.conversationId,quotedReplyId:artifact.message.id,command:cases.B})
  assert.ok(seenContexts.at(-1).includes('尾段验收'))
  await turn('将模拟经营需求拆到制作画布：地图、建筑、资源与经济循环。','production_canvas_create',{command:cases.C,productionSource:'地图资源与经济循环。'.repeat(1400)+'导入文件结束。'})
  assert.ok(seenContexts.at(-1).includes('导入文件结束。'))
  const all=await read()
  assert.deepEqual(all.map(p=>p.draft.board.groups.map(g=>g.title)),Object.values(cases).map(v=>v.groups.map(g=>g.title)))
  const [g]=original.draft.board.groups,[task]=original.draft.tasks
  const patch={action:'patch',planId:original.id,expectedDraftVersion:original.draft_version,ops:[{action:'group.layout',id:g.id,x:91,y:271}]}
  const key=crypto.randomUUID()
  assert.equal((await f.call(owner,path,'POST',patch,key)).status,200)
  assert.equal((await f.call(owner,path,'POST',patch,key)).status,200)
  assert.equal((await f.call(owner,path,'POST',patch)).status,409)
  assert.equal((await f.call(f.actors.viewer,path,'POST',patch)).status,404)
  await turn('补充《魂契》战士规格任务的完成条件。','production_canvas_patch',{command:{planId:original.id,ops:[{action:'task.update',id:task.id,fields:[{name:'completionCriteria',value:'侧视持剑轮廓可辨。'}],dependsOn:[]}]}})
  let p=(await read())[0]
  assert.equal(p.draft.board.groups[0].x,91)
  assert.deepEqual(p.draft.tasks.slice(1),original.draft.tasks.slice(1))
  assert.equal(p.draft.tasks[0].completionCriteria,'侧视持剑轮廓可辨。')
  const publish=async()=>{
    p=(await read())[0]
    const brief=await f.call(owner,base+'/'+p.id+'/brief','POST',{expectedDraftVersion:p.draft_version})
    const res=await f.call(owner,base+'/'+p.id+'/revisions','POST',{expectedDraftVersion:brief.data.draftVersion})
    assert.equal(res.status,201)
  }
  await publish()
  const first=(await f.call(owner,base+'/'+p.id+'/revisions/1')).data.snapshot
  assert.equal(first.board.groups[0].x,91)
  assert.equal((await f.call(owner,base+'/'+p.id+'/revisions/1/tasks/'+task.id+'/completion','POST',{})).status,200)
  assert.equal((await read())[0].results[task.id].status,'已完成')
  // Seed version records with synthetic metadata through the existing Asset service.
  const assetData={name:'战士剪影稿',type:'concept',source:{kind:'manual'},material:{id:crypto.randomUUID(),uri:'fixture:warrior',mediaType:'text/plain',mock:true},
    actual:{width:null,height:null,format:'txt',sizeBytes:32},specification:{usage:'角色规格',visualStyle:'剪影',target:{width:null,height:null,format:null,engine:null},constraints:[],referenceAssetIds:[]},changeNote:'Fixture'}
  const withAssets=fn=>withTransaction(f.pool,({client})=>fn(new ServerModeService(createPostgresRepositories(f.pool,{client}))))
  const asset=await withAssets(s=>s.createAsset(f.projectId,assetData))
  p=(await read())[0]
  const choose=await f.call(owner,path,'POST',{action:'patch',planId:p.id,expectedDraftVersion:p.draft_version,pin:{taskId:task.id,assetId:asset.asset.id,versionId:asset.version.id}})
  assert.equal(choose.status,200,JSON.stringify(choose.error))
  await withAssets(s=>s.appendAssetVersion(f.projectId,asset.asset.id,1,{...assetData,changeNote:'另一版',selectCurrent:true}))
  p=(await read())[0]
  const change=await f.call(owner,path,'POST',{action:'patch',planId:p.id,expectedDraftVersion:p.draft_version,ops:[{action:'task.update',id:task.id,instructions:'补充受击方向的辨识要求。'}]})
  assert.equal(change.status,200)
  await publish()
  p=(await read())[0]
  assert.equal(p.results[task.id].status,'待复核')
  assert.deepEqual(p.draft.board.pins.map(pin=>[pin.versionId,pin.planRevision,pin.primary]),[[asset.version.id,1,true]])
  assert.deepEqual((await f.call(owner,base+'/'+p.id+'/revisions/1')).data.snapshot,first)
  const illegal=await f.call(owner,path,'POST',{action:'patch',planId:p.id,expectedDraftVersion:p.draft_version,ops:[{action:'group.update',id:g.id,title:'应回滚'},{action:'task.dependencies',id:task.id,dependsOn:[task.id]}]})
  assert.equal(illegal.status,422)
  assert.deepEqual((await read())[0].draft,p.draft)
  const legacyRemoval=await f.call(owner,base+'/'+p.id+'/draft','PATCH',{expectedDraftVersion:p.draft_version,title:p.title,brief:p.draft.brief,tasks:[]})
  assert.equal(legacyRemoval.status,422)
  const protectedRemoval=await f.call(owner,path,'POST',{action:'patch',planId:p.id,expectedDraftVersion:p.draft_version,ops:[{action:'task.remove',id:task.id}]})
  assert.equal(protectedRemoval.status,409)
  assert.deepEqual((await read())[0].draft,p.draft)
  const writes=(await f.pool.query('SELECT (SELECT count(*) FROM workflow_executions)::int AS workflows,(SELECT count(*) FROM agent_invocations WHERE kind=\'tool\')::int AS tools')).rows[0]
  assert.deepEqual(writes,{workflows:0,tools:0})

  if(process.env.FORGE_PP02_BROWSER==='true'){
    const server=createForgeServer(config,f.pool)
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    const origin='http://127.0.0.1:'+server.address().port
    config.corsOrigins.add(origin)
    const browser=await openChrome()
    try{
      const {call,evaluate,navigate,wait,clickSelector,capture}=browser
      await call('Emulation.setDeviceMetricsOverride',{width:1440,height:960,deviceScaleFactor:1,mobile:false})
      for(const cookie of owner.cookie.split('; ')){
        const split=cookie.indexOf('=')
        await call('Network.setCookie',{name:cookie.slice(0,split),value:cookie.slice(split+1),url:origin})
      }
      const url=origin+'/?view=canvas&project='+f.projectId+'&canvas='+canvas.id
      await navigate(url)
      await wait('document.querySelectorAll(".pp-stage").length===11','project canvas projection')
      await clickSelector('button[title="收起图层"]')
      await clickSelector('button[title="收起属性"]')
      await capture('canvas',process.env.FORGE_PP02_EVIDENCE_DIR,'.pp-overview')
      const stage='[data-stage="'+g.id+'"]'
      const measure=await evaluate(`(async()=>{
        const stage=document.querySelector(${JSON.stringify(stage)})
        const other=[...document.querySelectorAll('.pp-stage')].find(el=>el!==stage)
        const icon=other.querySelector('[aria-label="重命名阶段"] svg')
        const original=window.fetch
        window.fetch=async(...args)=>{
          if(String(args[0]).includes('/production-plans/canvas/'))await new Promise(resolve=>setTimeout(resolve,100))
          return original(...args)
        }
        const start=performance.now()
        stage.querySelector('[aria-label="收起阶段"]').click()
        while(stage.querySelector('[data-task]')&&performance.now()-start<3000)await new Promise(requestAnimationFrame)
        return {firstFrameMs:performance.now()-start,unrelatedIconPreserved:icon===other.querySelector('[aria-label="重命名阶段"] svg')}
      })()`)
      console.log('PP04 collapse',measure)
      await wait('!document.querySelector('+JSON.stringify(stage+' [data-task]')+')','collapsed')
      assert.ok(await (async()=>{for(let i=0;i<100;i++){if((await read())[0].draft.board.groups[0].collapsed)return true;await new Promise(resolve=>setTimeout(resolve,25))}})(),'collapse persisted')
      await evaluate('location.reload();true')
      await wait('Boolean(document.querySelector('+JSON.stringify(stage+' button[aria-label="展开阶段"]')+'))','restored collapse')
      await clickSelector(stage+' button[aria-label="展开阶段"]')
      await clickSelector('[data-task="'+task.id+'"]')
      await wait('Boolean(document.querySelector(".pp-dialog"))','task reader')
      await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true})
      await capture('task-390',process.env.FORGE_PP02_EVIDENCE_DIR,'.pp-dialog')
      assert.equal(await evaluate('document.querySelectorAll(".pp-dialog select").length'),0)
      await evaluate("document.querySelector('.pp-dialog [name=instructions]').focus();document.querySelector('.pp-dialog [name=instructions]').select();true")
      await call('Input.insertText',{text:'在画布中保存的战士受击方向验收规格。'})
      await browser.activate('保存任务','.pp-dialog button[type=submit]')
      await wait('!document.querySelector(".pp-dialog")','task edit saved')
      await turn('读取当前战士任务的最新需求。','discussion')
      assert.ok(seenPrompts.at(-1).includes('在画布中保存的战士受击方向验收规格。'))
      assert.deepEqual(browser.errors,[])
    }finally{await browser.close();await new Promise(resolve=>{server.close(resolve);server.closeAllConnections()})}
  }
})

test('stage and task patches preserve identities and resolve the final dependency graph',async()=>{
  const {applyBoardOps}=await import('../server/src/modules/production-plans/board.ts')
  const {productionCanvasWriteIntent}=await import('../server/src/modules/agent-runtime/director-plan.ts')
  assert.equal(productionCanvasWriteIntent('讨论一下武器设计','production_canvas_create'),false)
  assert.equal(productionCanvasWriteIntent('删除阶段会影响资产吗？','production_canvas_patch'),false)
  const p={draft:{board:{x:0,groups:[]},tasks:[]}}
  const add=(id,groupId)=>({action:'task.add',id,groupId,title:id,instructions:'需求',expectedOutput:'成果',completionCriteria:'验收'})
  applyBoardOps(p,[{action:'group.add',id:'a',title:'设计',description:'设计内容'},{action:'group.add',id:'b',title:'验证',description:'验证内容'},add('one','a'),add('two','b')])
  const position=p.draft.board.groups[1].x
  applyBoardOps(p,[{action:'task.move',id:'one',groupId:'b',beforeId:'two'},{action:'group.remove',id:'a'},{action:'task.dependencies',id:'two',dependsOn:['one']},{action:'group.update',id:'b',title:'试玩验证'}])
  assert.equal(p.draft.board.groups[0].x,position)
  assert.deepEqual(p.draft.tasks.map(t=>[t.id,t.groupId,t.dependsOn]),[['one','b',[]],['two','b',['one']]])
  applyBoardOps(p,[{action:'task.remove',id:'one'},{action:'task.dependencies',id:'two',dependsOn:[]}])
  assert.throws(()=>applyBoardOps(p,[add('one','b')]))
})

test('explicit layout preserves manually placed legacy tasks, dependencies and pins until requested',async()=>{
  const {applyBoardOps}=await import('../server/src/modules/production-plans/board.ts')
  const plan={id:'plan',draft:{board:{x:25,y:42,groups:[],pins:[{versionId:'fixed'}]},tasks:[]}}
  applyBoardOps(plan,['g1','g2'].map(id=>({action:'group.add',id,title:id,description:id})))
  applyBoardOps(plan,[{action:'group.layout',id:'g1',x:721,y:18,collapsed:true}])
  assert.equal(plan.draft.board.groups[0].x,721)
  const before=structuredClone(plan.draft)
  applyBoardOps(plan,[{action:'board.arrange',id:'plan'}])
  const [first,second]=plan.draft.board.groups
  assert.equal(first.collapsed,true)
  assert.equal(first.x,second.x)
  assert.ok(second.y>first.y)
  assert.deepEqual(plan.draft.board.pins,before.board.pins)
  assert.deepEqual(plan.draft.tasks,before.tasks)
})

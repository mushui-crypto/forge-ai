import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'vite'
import { openChrome } from './lib/workflow-fixture-chrome.mjs'

const realReply=process.env.FORGE_DIRECTOR_R4_BODY_FILE?await readFile(process.env.FORGE_DIRECTOR_R4_BODY_FILE,'utf8'):null
assert.equal(realReply===null||realReply.length>0,true,'R4 browser fixture must contain the persisted reply')
const realReplyLiteral=JSON.stringify(realReply)
const vite=await createServer({server:{host:'127.0.0.1',port:0,watch:null,hmr:false}})
const evidence=process.env.FORGE_DIRECTOR_EVIDENCE_DIR
let browser
try{
  await vite.listen()
  browser=await openChrome()
  browser.onEvent('Runtime.consoleAPICalled',event=>{
    if(event.type==='error')console.error(event.args.map(arg=>arg.description??arg.value).join(' '))
  })
  await browser.call('Page.addScriptToEvaluateOnNewDocument',{source:`(() => {
    document.cookie='forge_csrf=fixture-token; path=/'
    const storage=sessionStorage, fixture=window.directorFixture={mode:storage.getItem('fixture-mode')||'plan',reads:0,writes:0,submissions:[],r4Reply:${realReplyLiteral}}
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{fixture.clipboard=value}}})
    const now=new Date().toISOString(), past=new Date(Date.now()-30000).toISOString()
    const user={id:'user',email:'fixture@example.test',displayName:'Fixture'}
    const project={id:'project',name:'战士角色方案',revision:1,role:'owner',updatedAt:now}
    const doc={id:'canvas',projectId:project.id,revision:1,objectIds:[],createdAt:now,updatedAt:now}
    const savedText={id:'design-note',projectId:'project',documentId:'canvas',kind:'text',revision:1,position:{x:60,y:60},size:{width:320,height:160},
      content:{name:'废土设计',text:'## 已保存的正文'},source:{kind:'task',taskId:'task',taskRunId:'run'},references:[]}
    const objects=JSON.parse(storage.getItem('fixture-canvas-objects')||'null')??[savedText]
    doc.objectIds=objects.map(object=>object.id)
    const prompt='为当前游戏设计战士角色。\\n'+('覆盖定位、轮廓、技能和战斗反馈。'.repeat(45))
    const conversation={id:'thread',projectId:'project',canvasId:'canvas',title:prompt.slice(0,80)}
    const readingSample=['- 列表正文','  1. 嵌套正文','','| 字段 | 内容 |','| --- | --- |','| 长标识符 | '+ 'long_identifier_'.repeat(40)+' |','','~~~','code_'.repeat(90),'~~~','',''].join('\\n')
    const partial='## 战士角色方案\\n\\n**定位**：守护型近战。\\n\\n'+('前线保护与反击的节奏设计。\\n\\n'.repeat(45))+readingSample
    if(!storage.getItem('fixture-seeded')){
      storage.setItem('forge-director-target:user',JSON.stringify({projectId:'project',canvasId:'canvas',conversationId:'thread'}))
      storage.setItem('fixture-seeded','yes')
    }
    fixture.change=mode=>{fixture.mode=mode;storage.setItem('fixture-mode',mode)}
    const base=window.fetch.bind(window)
    window.fetch=async(url,options)=>{
      const path=new URL(url,location.href).pathname
      if(!path.startsWith('/api/v1/'))return base(url,options)
      let data={plans:[],items:[],assets:[],drafts:[],bindings:[],definitions:[],executions:[],runs:[]}
      if(path.endsWith('/auth/me'))data={user}
      else if(path.endsWith('/projects'))data={projects:[project]}
      else if(path.endsWith('/canvases'))data={canvases:[doc]}
      else if(path.endsWith('/canvases/canvas')){
        if(options?.method==='PATCH'){
          const patch=JSON.parse(options.body)
          fixture.canvasPatch=patch
          const byId=new Map(objects.map(object=>[object.id,object]))
          for(const id of patch.deleteIds??[])byId.delete(id)
          for(const object of patch.upsert)byId.set(object.id,object)
          objects.splice(0,objects.length,...patch.objectIds.map(id=>byId.get(id)))
          doc.revision++
          doc.objectIds=patch.objectIds
          storage.setItem('fixture-canvas-objects',JSON.stringify(objects))
        }
        data={document:doc,objects}
      }
      else if(path.endsWith('/node-manifests'))data={manifests:[],models:{}}
      else if(path.endsWith('/agent-traces/access'))data={enabled:true}
      else if(path.endsWith('/agent-traces/runs/run'))data={
        projectId:'project',conversationId:'thread',truncated:false,
        execution:{taskId:'task',runId:'run',kind:'director',title:'Director 回合',createdAt:past,durationMs:120000,
          runStatus:'paused',jobStatus:'outcome_unknown',models:[],toolCalls:0,usage:{knownTotal:null,recorded:0,modelCalls:1}},
        recovery:{actions:['rerun'],reason:'执行中断。原调用结果和费用可能未知。'},
        incident:{reason:'provider_outcome_unknown',attempt:1,at:now},
        nodes:[{id:'call',phase:'decision',name:'director.plan',status:'outcome_unknown',errorCode:'timeout',at:past}],
        workflowNodes:[{executionId:'workflow-run',nodeId:'A',status:'succeeded',reason:null,outputCount:1},
          {executionId:'workflow-run',nodeId:'B',status:'failed',reason:'definitive',outputCount:0}]
      }
      else if(path.endsWith('/agent-models'))data={text:'fixture-text',image:'gpt-image-2.6'}
      else if(path.endsWith('/conversations/thread/messages')&&options?.method==='POST'){
        const submission=JSON.parse(options.body)
        fixture.submissions.push(submission)
        if(submission.quotedReplyId==='final')fixture.decomposeState='queued'
        data={projectId:'project',canvasId:'canvas',conversationId:'thread',runId:'new-run'}
      }
      else if(path.endsWith('/continue/run')&&options?.method==='POST'){fixture.writes++;fixture.change('resuming');data={runId:'next'}}
      else if(path.endsWith('/conversations'))data={conversations:[conversation]}
      else if(path.endsWith('/runs/run/control')){fixture.writes++;fixture.change('cancelled')}
      else if(path.endsWith('/conversations/thread')){
        fixture.reads++
        if(fixture.mode==='offline')throw new TypeError('offline')
        const complete=['done','artifact','r4-real','clarification','game-plan'].includes(fixture.mode), cancelled=fixture.mode==='cancelled'
        const failed=['failed','workflow-failed','partial-delivery'].includes(fixture.mode), paused=fixture.mode==='paused'
        const preview=['reply','cancelled','failed','workflow-failed'].includes(fixture.mode)?partial:null
        const savedPartial=fixture.mode==='failed'?partial+'继续保存的正文。'.repeat(1800)+'完整读取到结尾。':null
        const messages=[{id:'prompt',role:'user',kind:'prompt',content:prompt}]
        if(complete)messages.push({id:'final',runId:'run',role:'assistant',kind:fixture.mode==='clarification'?'clarification':'reply',
          ...(fixture.mode==='artifact'?{artifact:{type:'design',title:'盾牌设计文档',summary:'核心循环与反馈'},content:partial+'## 验收清单\\n\\n'+('完整段落。'.repeat(3000))+'保留结尾。'}
            :fixture.mode==='game-plan'?{artifact:{type:'design',title:'回声港 · 游戏策划',summary:'探索循环、制作任务与交付验收'},content:'# 回声港 · 游戏策划\\n\\n## 核心循环\\n玩家在雾港规划航线、收集信标，带回物资后升级船只。每次出航的风险和返航收益由潮汐共同决定。\\n\\n## 资产清单\\n首关需要港口场景、两艘船、三种信标，以及启航和返航的音效。\\n\\n## 交付验收\\n玩家能在十分钟内完成一次往返，理解潮汐预警，结算后保留升级与物资。'}:fixture.mode==='clarification'?{content:'请补充上一条策划正文，我才能从第十二章继续。'}:fixture.mode==='r4-real'?{content:fixture.r4Reply}:{content:partial+'- 最终建议：强化盾反。'})})
        const events=[
          {id:'plan',type:'director.plan',at:past,status:fixture.mode==='plan'?'pending':'succeeded'},
          {id:'claim',type:'claimed',at:past,status:null},
          {id:'ctx',type:'director_context_read',at:past,status:null},
          ...(fixture.mode==='plan'?[]:[{id:'reply',type:'director.reply',at:now,status:complete?'succeeded':cancelled?'outcome_unknown':failed?'failed':'pending'}]),
        ]
        const jobState=complete?'completed':cancelled?'outcome_unknown':paused?'paused':failed?'failed':'running'
        const recovery=cancelled?{actions:['rerun'],reason:'执行中断。原调用结果和费用可能未知。'}
          :paused?{actions:['resume'],reason:'可从已保存的执行进度继续。'}
          :failed?{actions:[],reason:'当前执行路径不支持安全重试。已完成成果仍可使用。'}:{actions:[],reason:''}
        data={conversation,messages,runs:[{id:'run',messageId:'prompt',jobState,failureReason:cancelled?'stream_timeout':null,workflowFailure:fixture.mode==='workflow-failed'?'partial':null,recovery,deliveries:complete||fixture.mode==='partial-delivery'?[{id:savedText.id,kind:'text',name:'废土设计'}]:[],steps:[],startedAt:past,completedAt:complete||cancelled||paused||failed?now:null}],invocations:[],progress:{version:1,runs:[{runId:'run',preview,partial:savedPartial,events}]}}
        if(fixture.decomposeState){
          data.runs.push({id:'decompose',messageId:'conversion',conversionSourceId:'final',steps:[],jobState:fixture.decomposeState})
          if(fixture.decomposeState==='completed')data.convertedPlans={final:'board'}
        }
        if(['resuming','resumed'].includes(fixture.mode)){
          const finished=fixture.mode==='resumed'
          const content=partial+'续写的段落。'
          data.runs[0].jobState='outcome_unknown'
          data.runs.push({id:'next',continueFrom:'run',messageId:'prompt',steps:[],jobState:finished?'completed':'running',startedAt:now})
          data.progress.runs.push({runId:'next',partial:content,preview:content,events:[]})
          if(finished)messages.push({id:'final',runId:'next',role:'assistant',kind:'reply',content})
        }

      }
      return Response.json({data,error:null,meta:{}})
    }
  })()`})
  await browser.call('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false})
  const address=new URL('?view=canvas&project=project&canvas=canvas',vite.resolvedUrls.local[0]).href
  async function reload(){
    const previous=await browser.evaluate('performance.timeOrigin')
    await browser.call('Page.reload')
    await browser.wait(`performance.timeOrigin!==${previous} && document.readyState!=='loading'`,'new fixture document')
  }
  async function navigate(url){
    await browser.call('Page.navigate',{url})
    await browser.wait(`location.href===${JSON.stringify(url)} && document.readyState!=='loading'`,'fixture navigation')
  }
  await navigate(address)
  const run='.server-director-thread.is-compact [data-run-id="run"]'
  const query=selector=>`document.querySelector(${JSON.stringify(selector)})`
  const runNode=query(run), progress=query(run+' details'), reply=query(run+' .director-reply')
  async function capture(name){
    await browser.evaluate(`(() => {
      const log=document.querySelector('.server-director-messages')
      log.scrollTop+=${runNode}.getBoundingClientRect().top-log.getBoundingClientRect().top
    })()`)
    await browser.capture(name,evidence,'.server-director-thread.is-compact')
  }
  await browser.wait(`${progress}?.open === true`,'execution process is initially open')
  assert.equal(await browser.evaluate(`${runNode}.querySelector('[role=status]').textContent`),'正在分析任务')
  assert.equal(await browser.evaluate("document.querySelectorAll('.server-director-thread.is-compact > h3, .server-director-messages .is-user').length"),1)
  assert.ok(await browser.evaluate(`Boolean(${runNode}.querySelector('.director-elapsed'))`))
  await browser.wait(`${runNode}.textContent.includes('等待新的执行更新')`,'idle status retains real phase')
  assert.equal(await browser.evaluate("document.querySelector('.director-session-bar').getBoundingClientRect().height"),40)
  await browser.activate('新对话','.director-session-bar button')
  await browser.wait("Boolean(document.querySelector('.canvas-agent-new')) && !document.querySelector('.director-run-status')",'new conversation leaves the running conversation intact')
  await browser.clickSelector('[aria-label="对话历史"]')
  await browser.clickSelector('.canvas-agent-history-popover .director-history-name')
  await browser.wait(`${progress}?.open === true`,'history restores the running conversation')
  await capture('01-execution')
  await browser.evaluate("directorFixture.change('reply'); true")
  await browser.wait(`${reply}?.querySelector('h2')?.textContent === '战士角色方案'`,'streamed Markdown')
  const readingStyles=`(() => {
    const root=${reply}
    const style=selector=>getComputedStyle(root.querySelector(selector))
    const box=selector=>root.querySelector(selector)
    return {
      body:[style('p').fontSize,style('p').fontWeight,style('p').lineHeight],
      list:[style('li').fontSize,style('li').fontWeight,style('li').lineHeight],
      heading:style('h2').fontSize,
      table:style('table').fontSize,
      code:style('pre code').fontSize,
      tableScrolls:box('.director-table-scroll').scrollWidth>box('.director-table-scroll').clientWidth,
      codeScrolls:box('pre').scrollWidth>box('pre').clientWidth,
      fits:root.scrollWidth<=root.clientWidth,
    }
  })()`
  const streamedStyles=await browser.evaluate(readingStyles)
  assert.deepEqual(streamedStyles,{
    body:['14px','400','24.5px'],list:['14px','400','24.5px'],
    heading:'16px',table:'13px',code:'13px',tableScrolls:true,codeScrolls:true,fits:true,
  })
  assert.equal(await browser.evaluate(`${progress}.open`),false)
  await browser.clickSelector(run+' summary')
  assert.equal(await browser.evaluate(`${progress}.open`),true)
  await browser.evaluate(`window.previousAgent = ${runNode}; true`)
  await reload()
  await browser.wait(`!window.previousAgent && Boolean(${reply})`,'saved preview after refresh')
  await browser.evaluate(`window.previousAgent = ${runNode}; directorFixture.change('offline'); true`)
  await browser.wait("document.querySelector('.server-error[role=status]')?.textContent.includes('重新获取')",'separate network state')
  assert.ok(await browser.evaluate(`Boolean(${reply})`))
  await browser.evaluate("const log=document.querySelector('.server-director-messages'); log.scrollTop=0; log.dispatchEvent(new Event('scroll')); true")
  await browser.evaluate("directorFixture.change('done'); true")
  await browser.wait(`${reply}?.textContent.includes('强化盾反')`,'final Markdown after reconnection')
  assert.deepEqual(await browser.evaluate(readingStyles),streamedStyles)
  assert.equal(await browser.evaluate(`window.previousAgent === ${runNode}`),true)
  assert.equal(await browser.evaluate("document.querySelectorAll('.director-reply').length"),1)
  assert.equal(await browser.evaluate('directorFixture.writes'),0)
  assert.equal(await browser.evaluate("document.querySelector('.server-director-messages').scrollTop"),0)
  await browser.clickSelector('[aria-label="对话历史"]')
  await browser.clickSelector('.canvas-agent-history-popover button[aria-current=true]')
  await browser.wait(`${reply}?.textContent.includes('强化盾反')`,'conversation is available through history')
  await capture('02-complete')
  await browser.evaluate("directorFixture.change('reply'); true")
  await browser.wait(`Boolean(${runNode}?.querySelector('[aria-label=取消]'))`,'existing cancel control')
  await browser.activate('取消',run+' [aria-label=取消]')
  await browser.wait(`Boolean(${runNode}?.querySelector('.director-reply-incomplete'))`,'cancelled request retains incomplete text')
  assert.equal(await browser.evaluate('directorFixture.writes'),1)
  assert.match(await browser.evaluate(`${runNode}.textContent`),/执行中断/)
  assert.match(await browser.evaluate(`${reply}.textContent`),/盾|战士/)
  await browser.clickSelector(run+' .director-progress summary')
  const interruptedProgress=await browser.evaluate(`${runNode}.querySelector('.director-progress').textContent`)
  assert.match(interruptedProgress,/执行中断/)
  assert.doesNotMatch(interruptedProgress,/结果待核对|结果待确认|正在核查|等待新的执行更新/)
  await browser.clickSelector(run+' .director-recovery summary')
  await browser.capture('recovery-desktop',evidence,run+' .director-recovery')
  assert.equal(await browser.evaluate(`Boolean(${runNode}.querySelector('.director-recovery')) && !${runNode}.textContent.includes('自动拆解任务清单')`),true)
  await browser.call('Emulation.setDeviceMetricsOverride',{width:780,height:860,deviceScaleFactor:1,mobile:false})
  await browser.capture('recovery-narrow',evidence,run+' .director-recovery')
  await browser.call('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false})
  await capture('03-interrupted')
  await browser.click('继续生成',run+' button')
  await browser.wait("document.querySelector('[data-run-id=next]')?.textContent.includes('正在续写')",'continuation in the same message')
  assert.equal(await browser.evaluate("document.querySelectorAll('.director-run-status').length"),1)
  await reload()
  await browser.wait("document.querySelector('[data-run-id=next]')?.textContent.includes('续写的段落。')",'resumed body survives refresh')
  await browser.capture('resuming',evidence,'[data-run-id=next] .director-run-timing')
  await browser.evaluate("directorFixture.change('resumed'); true")
  await browser.wait("document.querySelector('[data-run-id=next] [role=status]')?.textContent==='已完成'",'completed continuation')
  assert.equal(await browser.evaluate("document.querySelectorAll('.director-run-status').length"),1)
  await browser.evaluate("directorFixture.change('game-plan'); true")
  await reload()
  await browser.wait(`${runNode}?.textContent.includes('自动拆解任务清单')`,'completed design offers conversion')
  const cta=run+' button.director-decompose'
  const dims=await browser.evaluate(`(()=>{const el=${query(cta)},s=getComputedStyle(el);return [s.height,s.borderRadius,s.paddingLeft,s.fontSize,s.marginTop,s.backgroundImage.includes('gradient')]})()`)
  assert.deepEqual(dims,['36px','8px','12px','14px','12px',true])
  await browser.capture('conversion-plan',evidence,cta)
  await browser.evaluate(`${query(cta)}.click();${query(cta)}.click();true`)
  await browser.wait(`${query(cta)}?.textContent==='正在拆解任务…'`,'conversion submitted')
  assert.equal(await browser.evaluate('directorFixture.submissions.filter(s=>s.quotedReplyId==="final").length'),1)
  await browser.evaluate("directorFixture.decomposeState='failed'")
  await browser.wait(`${query(cta)}?.textContent==='重新拆解任务'`,'failed conversion')
  await browser.evaluate("directorFixture.decomposeState='completed'")
  await browser.wait(`${query(cta)}?.textContent==='查看制作画布'`,'linked board')


  await browser.evaluate("directorFixture.change('clarification'); true")
  await reload()
  await browser.wait(`${runNode}?.textContent.includes('请补充上一条策划正文')`,'clarification rendered')
  assert.equal(await browser.evaluate(`${runNode}.textContent.includes('自动拆解任务清单')`),false)
  await browser.capture('clarification',evidence,run+' .director-reply')
  await browser.evaluate("directorFixture.change('failed'); true")
  await reload()
  await browser.wait(`Boolean(${runNode}) && ${runNode}.querySelector('[role=status]')?.textContent === '执行失败'`,'non-retryable failure status')
  assert.match(await browser.evaluate(`${runNode}.textContent`),/当前执行路径不支持安全重试/)
  assert.match(await browser.evaluate(`${reply}.textContent`),/完整读取到结尾/)
  assert.equal(await browser.evaluate(`${runNode}.querySelectorAll('button').length`),2)
  await browser.click('复制正文',run+' button')
  await browser.wait("document.querySelector('.server-director-thread.is-compact').textContent.includes('已复制')",'copy interrupted body')
  assert.match(await browser.evaluate('window.directorFixture.clipboard'),/完整读取到结尾。$/)
  await browser.evaluate("directorFixture.change('paused'); true")
  await reload()
  await browser.wait(`Boolean(${runNode}) && ${runNode}.querySelector('[role=status]')?.textContent === '已暂停'`,'paused status')
  assert.equal(await browser.evaluate(`Boolean(${runNode}.querySelector('[aria-label="继续"]'))`),true)
  await browser.evaluate("directorFixture.change('partial-delivery'); true")
  await browser.wait(`${runNode}?.querySelector('[role=status]')?.textContent === '部分产物已交付'`,'partial run keeps verified result')
  assert.match(await browser.evaluate(`${runNode}.textContent`),/废土设计/)
  await reload()
  await browser.wait(`${runNode}?.querySelector('[role=status]')?.textContent === '部分产物已交付'`,'verified partial result persists across refresh')
  await browser.evaluate("directorFixture.change('workflow-failed'); true")
  await reload()
  await browser.wait(`Boolean(${runNode}) && ${runNode}.querySelector('[role=status]')?.textContent === 'Workflow 部分完成'`,'partial Workflow status')
  assert.match(await browser.evaluate(`${runNode}.textContent`),/已完成成果仍可使用/)
  assert.equal(await browser.evaluate(`${runNode}.querySelectorAll('button').length`),2)
  await browser.call('Emulation.setDeviceMetricsOverride',{width:780,height:860,deviceScaleFactor:1,mobile:false})
  await browser.wait(`Boolean(${reply}?.querySelector('table')) && ${runNode}?.getBoundingClientRect().width>0 && document.documentElement.scrollWidth<=innerWidth`,'narrow panel fits')
  assert.deepEqual(await browser.evaluate(readingStyles),streamedStyles)
  for(const [mode,size] of [['compact','13px'],['comfortable','16px']]){
    await browser.evaluate(`document.querySelector('.server-director-messages').dataset.readingMode=${JSON.stringify(mode)}; true`)
    const styles=await browser.evaluate(readingStyles)
    assert.equal(styles.body[0],size)
    assert.deepEqual(styles.list,styles.body)
    assert.equal(styles.fits,true)
  }
  await browser.evaluate("delete document.querySelector('.server-director-messages').dataset.readingMode; true")
  await capture('04-narrow')
  await browser.call('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false})
  await navigate(new URL('?view=trace&project=project&traceRun=run',vite.resolvedUrls.local[0]).href)
  await browser.wait("Boolean(document.querySelector('[aria-label=异常诊断]'))",'Trace incident detail')
  await browser.wait("document.querySelector('[aria-label=\"关联 Workflow\"]')?.textContent.includes('definitive')",'linked Workflow failure')
  assert.match(await browser.evaluate("document.querySelector('[aria-label=异常诊断]').textContent"),/费用状态\s*未知.*调用证据\s*未记录/)
  await browser.capture('05-trace',evidence,'[aria-label="异常诊断"]')
  await browser.evaluate("directorFixture.change('done'); true")
  await navigate(address)
  await browser.wait(`${runNode}?.querySelector('[role=status]')?.textContent === '已完成'`,'completed run allows next turn')
  assert.equal(await browser.evaluate(`${runNode}.textContent.includes('自动拆解任务清单')`),false)
  const input='textarea[aria-label="继续对话"]'
  const inputNode=query(input)
  const menu=query('[role="listbox"][aria-label="快捷指令"]')
  const params=query('.canvas-agent-options[aria-label="生成设置"]')
  const key=async(key,windowsVirtualKeyCode)=>{
    const event={key,windowsVirtualKeyCode,nativeVirtualKeyCode:windowsVirtualKeyCode}
    await browser.call('Input.dispatchKeyEvent',{type:'keyDown',...event})
    await browser.call('Input.dispatchKeyEvent',{type:'keyUp',...event})
  }
  const replaceInput=async value=>{
    await browser.wait(`Boolean(${inputNode}) && !${inputNode}.readOnly`,'composer editable')
    await browser.evaluate(`${inputNode}.focus(); ${inputNode}.select(); true`)
    await browser.call('Input.insertText',{text:value})
  }
  assert.equal(await browser.evaluate(`${inputNode}.placeholder`),'描述你想完成的任务，输入 / 调用工具…')
  assert.equal(await browser.evaluate(`Boolean(${params})`),false)
  for(const text of ['https://forge.example/image','/image/example','正文里的 /image']){
    await replaceInput(text)
    assert.equal(await browser.evaluate(`Boolean(${menu})`),false)
  }
  await replaceInput('/')
  await browser.wait(`${menu}?.querySelectorAll('[role=option]').length===3`,'registered commands')
  await key('ArrowDown',40)
  assert.match(await browser.evaluate(`${menu}.querySelector('[aria-selected=true]').textContent`),/文本创作/)
  await key('Escape',27)
  await browser.wait(`!${menu}`,'escape closes commands')
  await replaceInput('/i')
  await browser.wait(`Boolean(${menu})`,'commands reopen')
  await browser.clickSelector('.director-session-bar > span')
  await browser.wait(`!${menu}`,'outside click closes commands')
  await replaceInput('/模型')
  await browser.wait(`${menu}?.querySelectorAll('[role=option]').length===1`,'Chinese command filter')
  await browser.evaluate(`${inputNode}.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true})); true`)
  await key('Enter',13)
  assert.equal(await browser.evaluate('directorFixture.submissions.length'),0)
  assert.equal(await browser.evaluate(`Boolean(${params})`),false)
  await browser.evaluate(`${inputNode}.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true})); true`)
  await replaceInput('/model')
  await browser.clickSelector('.canvas-agent-command-menu [role=option]')
  await browser.wait(`Boolean(${params})`,'model settings via click')
  await browser.clickSelector('[aria-label="关闭模型设置"]')
  await replaceInput('/image 画盾牌')
  await browser.evaluate(`${inputNode}.setSelectionRange(6,6); true`)
  // Edit the command prefix while keeping an existing body after the caret.
  await key('Backspace',8)
  await browser.wait(`${menu}?.querySelectorAll('[role=option]').length===1`,'English prefix filter')
  await key('Enter',13)
  await browser.wait(`Boolean(${params})`,'image options via keyboard')
  assert.match(await browser.evaluate(`${inputNode}.value`),/画盾牌/)
  await browser.clickSelector('[aria-label="移除创作工具"]')
  assert.equal(await browser.evaluate(`Boolean(${params})`),false)
  assert.match(await browser.evaluate(`${inputNode}.value`),/画盾牌/)
  await replaceInput('/image')
  await browser.wait(`Boolean(${menu})`,'image command reopens')
  await key('Enter',13)
  for(const [label,option] of [['生成图片数量','2 张'],['图片分辨率','2K'],['图片比例','4:3']]){
    await browser.clickSelector(`.canvas-agent-options [aria-label^="${label}："]`)
    await browser.click(option,'.canvas-agent-option-popover button')
  }
  await browser.wait("!document.querySelector('.canvas-agent-option-popover')",'image options closed')
  await replaceInput('请生成盾牌图片')
  await key('Enter',13)
  await browser.wait('directorFixture.submissions.length===1','image request sent')
  assert.deepEqual(await browser.evaluate('directorFixture.submissions[0]'),{
    prompt:'请生成盾牌图片',generationType:'image',imageCount:2,imageSize:'2048x2048',aspectRatio:'4:3',
  })
  await browser.wait(`!${params} && ${inputNode}.value === ''`,'next turn returns to automatic')
  await replaceInput('只讨论盾牌的设计')
  await key('Enter',13)
  await browser.wait('directorFixture.submissions.length===2','automatic request sent')
  assert.deepEqual(await browser.evaluate('directorFixture.submissions[1]'),{prompt:'只讨论盾牌的设计'})
  await replaceInput('/text')
  await browser.wait(`Boolean(${menu})`,'text command')
  await key('Enter',13)
  await replaceInput('写一段盾牌介绍')
  await key('Enter',13)
  await browser.wait('directorFixture.submissions.length===3','text request sent')
  assert.deepEqual(await browser.evaluate('directorFixture.submissions[2]'),{prompt:'写一段盾牌介绍',generationType:'text'})
  await replaceInput('/image')
  await browser.wait(`Boolean(${menu})`,'image command before reload')
  await key('Enter',13)
  await browser.wait(`Boolean(${params})`,'unsubmitted image settings before reload')
  await reload()
  await browser.wait(`Boolean(${inputNode}) && !${params}`,'reload resets unsubmitted command')
  await browser.wait(`${reply}?.textContent.includes('强化盾反')`,'restored reply and delivery')
  await browser.click('复制',run+' button')
  const markdown=await browser.evaluate('directorFixture.clipboard')
  assert.match(markdown,/^## 战士角色方案/)
  assert.ok(markdown.endsWith('- 最终建议：强化盾反。'))
  await browser.click('完整阅读',run+' button')
  await browser.wait("document.querySelector('[role=dialog] .director-reply h2')?.textContent==='战士角色方案'",'full dialog reuses Markdown')
  await browser.click('关闭','[role=dialog] button')
  await browser.wait("!document.querySelector('[role=dialog]')",'reading closes')
  await browser.click('阅读文本',run+' button')
  await browser.wait("document.querySelector('[role=dialog] .director-reply h2')?.textContent==='已保存的正文'",'delivery reads the canvas text')
  await browser.click('关闭','[role=dialog] button')
  await browser.wait("!document.querySelector('[role=dialog]')",'delivery reading closes')
  await browser.click('引用回复',run+' button')
  await browser.wait("document.body.textContent.includes('已引用回复')",'reply reference chip')
  await replaceInput('继续完善')
  await key('Enter',13)
  await browser.wait("directorFixture.submissions.at(-1)?.quotedReplyId==='final'",'quote submits only the message reference')
  assert.equal(await browser.evaluate("directorFixture.submissions.at(-1).prompt"),'继续完善')
  await browser.click('添加到画布',run+' button')
  await browser.wait("Boolean(directorFixture.canvasPatch?.upsert?.length)",'explicit add commits through Canvas')
  assert.equal(await browser.evaluate('directorFixture.canvasPatch.upsert.at(-1).content.text'),markdown)
  await browser.evaluate("directorFixture.change('artifact'); true")
  await browser.wait("Boolean(document.querySelector('.artifact-card-main'))",'document has an Artifact card')
  await browser.clickSelector('.artifact-card-main')
  await browser.wait("document.querySelector('.artifact-reader .director-reply')?.textContent.endsWith('保留结尾。')",'complete long source')
  await browser.click('验收清单','.artifact-toc button')
  assert.ok(await browser.evaluate("document.querySelector('.artifact-reader-body').scrollTop>0"))
  await browser.click('全屏','.artifact-toolbar button')
  assert.equal(await browser.evaluate("document.querySelector('.artifact-reader').dataset.expanded"),'true')
  await browser.click('退出全屏','.artifact-toolbar button')
  await browser.click('复制完整内容','.artifact-toolbar button')
  assert.ok(await browser.evaluate("directorFixture.clipboard.length>12000&&directorFixture.clipboard.endsWith('保留结尾。')"))
  await browser.click('添加到画布','.artifact-toolbar button')
  await browser.wait("directorFixture.canvasPatch?.upsert?.some(o=>o.content.artifactReference?.messageId==='final')",'Canvas link saved')
  assert.ok(await browser.evaluate("directorFixture.canvasPatch.upsert.every(o=>!o.content.artifactReference||!('text' in o.content))"))
  await browser.click('引用内容','.artifact-toolbar button')
  await browser.wait("!document.querySelector('.artifact-reader') && document.body.textContent.includes('已引用回复')",'Artifact quote has a reference chip')
  assert.equal(await browser.evaluate(`${inputNode}.value`),'')
  await reload()
  await browser.wait("Boolean(document.querySelector('.artifact-card-main'))",'Artifact restored after refresh')
  const linkedNodeId=await browser.evaluate("JSON.parse(sessionStorage.getItem('fixture-canvas-objects')).find(o=>o.content.artifactReference)?.id")
  const linkedPreview=`[data-canvas-object-id="${linkedNodeId}"] .canvas-artifact-preview`
  // Both attachments were added at the same viewport center. Address the linked node by keyboard.
  await browser.activate('预览',linkedPreview+' button[aria-expanded="false"]')
  await browser.wait(`${query(linkedPreview+' p')}?.textContent.includes('战士角色方案')`,'Canvas preview reads the source after reload')
  await browser.activate('收起',linkedPreview+' button[aria-expanded="true"]')
  assert.equal(await browser.evaluate(`Boolean(${query(linkedPreview+' p')})`),false)
  await browser.activate('完整阅读',linkedPreview+' button:last-of-type')
  await browser.wait("document.querySelector('.artifact-reader .director-reply')?.textContent.endsWith('保留结尾。')",'Canvas reader resolves the same full source')
  await browser.click('关闭','.artifact-toolbar button')
  if(realReply!==null){
    const tailLine=realReply.split(/\r?\n/).filter(line=>line.trim()).at(-1)?.replace(/^#{1,6}\s*|^[\s>*+-]+/,'').replace(/[*_`~]/g,'').trim().slice(0,100)
    assert.ok(tailLine,'Actual reply must have a readable final line')
    await browser.evaluate("directorFixture.change('r4-real'); true")
    await reload()
    await browser.wait(`${reply}?.textContent.includes(${JSON.stringify(tailLine)})`,'persisted R4 reply renders through the end after refresh')
    await browser.click('复制',run+' button')
    assert.equal(await browser.evaluate('directorFixture.clipboard'),realReply,'copy preserves the exact persisted R4 body')
    await browser.click('完整阅读',run+' button')
    await browser.wait(`document.querySelector('[role=dialog] .director-reply')?.textContent.includes(${JSON.stringify(tailLine)})`,'full reader displays the end of the actual R4 reply')
    await browser.click('关闭','[role=dialog] button')
    await browser.wait("!document.querySelector('[role=dialog]')",'actual R4 reader closes')
    await browser.click('引用回复',run+' button')
    await browser.wait("document.body.textContent.includes('已引用回复')",'actual R4 reply creates a reference chip')
    assert.equal(await browser.evaluate(`${inputNode}.value`),'','quoting references the message without copying its full body into the composer')
  }
  console.log('Director browser acceptance passed: progress, Markdown, refresh, reconnect, stable reply, cancellation, slash commands, reply actions')
}catch(error){
  if(browser)console.error(await browser.evaluate(`(() => {
    const saved=JSON.parse(sessionStorage.getItem('fixture-canvas-objects')||'[]')
    const id=saved.find(object=>object.content?.artifactReference)?.id
    const object=id&&document.querySelector('[data-canvas-object-id="'+CSS.escape(id)+'"]')
    const preview=object?.querySelector('.canvas-artifact-preview')
    const button=preview?.querySelector('button[aria-expanded="false"]')
    const rect=element=>{if(!element)return null;const r=element.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height}}
    const hit=button?(()=>{const r=button.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)})():null
    const ancestors=[]
    for(let element=button;element&&ancestors.length<8;element=element.parentElement){const s=getComputedStyle(element);ancestors.push({tag:element.tagName,className:String(element.className||''),rect:rect(element),display:s.display,visibility:s.visibility,pointerEvents:s.pointerEvents,zIndex:s.zIndex,overflow:s.overflow})}
    const body=window.directorFixture?.r4Reply?'[persisted R4 body: '+window.directorFixture.r4Reply.length+' characters]':document.body.innerText.slice(0,800)
    return {body,focus:document.activeElement?.tagName,composer:document.querySelector('textarea')?.value,notice:document.querySelector('.server-error')?.textContent,disabled:document.querySelector('.canvas-agent-composer-wrap button[type=submit]')?.disabled,mode:window.directorFixture?.mode,reads:window.directorFixture?.reads,
      viewport:{width:innerWidth,height:innerHeight,scrollWidth:document.documentElement.scrollWidth},lastPointCheck:window.__fixturePointMiss,id,
      objectExists:Boolean(object),objectRect:rect(object),previewExists:Boolean(preview),previewRect:rect(preview),buttonExists:Boolean(button),buttonRect:rect(button),hit:hit?{tag:hit.tagName,className:String(hit.className||''),text:hit.textContent?.slice(0,120)}:null,ancestors}
  })()`),browser.errors)
  throw error
}finally{
  await browser?.close()
  await vite.close()
}

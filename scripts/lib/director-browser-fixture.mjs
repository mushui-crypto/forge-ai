export async function installDirectorFixture(browser,realReply,initialMode="plan"){
  await browser.call('Page.addScriptToEvaluateOnNewDocument',{source:`(() => {
    document.cookie='forge_csrf=fixture-token; path=/'
    const storage=sessionStorage, fixture=window.directorFixture={mode:storage.getItem('fixture-mode')||${JSON.stringify(initialMode)},reads:0,writes:0,submissions:[],r4Reply:${JSON.stringify(realReply)}}
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{fixture.clipboard=value}}})
    const now=new Date().toISOString(), past=new Date(Date.now()-30000).toISOString()
    const user={id:'user',email:'fixture@example.test',displayName:'Fixture'}
    const project={id:'project',name:'战士角色方案',revision:1,role:'owner',updatedAt:now}
    const doc={id:'canvas',projectId:project.id,revision:1,objectIds:[],createdAt:now,updatedAt:now}
    const savedText={id:'design-note',projectId:'project',documentId:'canvas',kind:'text',revision:1,position:{x:60,y:60},size:{width:320,height:160},
      content:{name:'废土设计',text:'## 已保存的正文'},source:{kind:'task',taskId:'task',taskRunId:'run'},references:[]}
    const material={id:'generated-material',uri:'forge://generated-material',mediaType:'image/png',mock:false}
    const savedImage={...savedText,id:'generated-image',kind:'image',content:{name:'横版场景',material},position:{x:300,y:220},size:{width:256,height:144}}
    const assetLayer=(id,versionId,y)=>({...savedImage,id,kind:'reference',position:{x:80,y},references:[{assetId:'scene-asset',versionId}]})
    const objects=JSON.parse(storage.getItem('fixture-canvas-objects')||'null')??(fixture.mode==='image-delivery'?[savedImage,savedText,assetLayer('current-layer','current-version',400),assetLayer('stale-layer','old-version',600)]:[savedText])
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
      else if(path.endsWith('/assets')&&fixture.mode==='image-delivery')data={items:[{id:'scene-asset',projectId:project.id,name:'图库场景',currentVersionId:'current-version',currentMaterial:material}]}
      else if(path.endsWith('/storage/uploads')&&options?.method==='POST')data={uploadId:'upload',uploadUrl:'/api/v1/fixture-media/put',headers:{}}
      else if(path.endsWith('/fixture-media/put')&&options?.method==='PUT')fixture.uploadedBytes=options.body.size
      else if(path.endsWith('/storage/uploads/upload/complete')&&fixture.uploadedBytes>0)data={material:{...material,materialId:material.id,storageState:'verified'}}
      else if(path.endsWith('/assets/scene-asset'))data={asset:{id:'scene-asset',currentVersionId:fixture.currentVersion??'current-version'},versions:[{id:'current-version',material}],versionMaterials:{'current-version':[{materialId:material.id,storageState:'verified'}]}}
      else if(path.includes('/storage/materials/')&&(path.endsWith('/preview')||path.endsWith('/original'))){
        const c=document.createElement('canvas');c.width=640;c.height=360
        const ctx=c.getContext('2d'),sky=ctx.createLinearGradient(0,0,0,360)
        sky.addColorStop(0,'#164665');sky.addColorStop(1,'#efa16f')
        ctx.fillStyle=sky;ctx.fillRect(0,0,640,360);ctx.fillStyle='#ffd49c'
        ctx.beginPath();ctx.arc(458,118,43,0,Math.PI*2);ctx.fill()
        for(const [color,points] of [['#526a7a',[[0,246],[130,132],[236,227],[372,116],[546,241],[640,168]]],['#254958',[[0,212],[96,262],[224,166],[310,246],[492,182],[640,237]]],['#15343e',[[0,280],[180,235],[334,302],[530,244],[640,265]]]]){
          ctx.fillStyle=color;ctx.beginPath();ctx.moveTo(0,360)
          for(const [x,y] of points)ctx.lineTo(x,y)
          ctx.lineTo(640,360);ctx.fill()
        }
        data={state:'ready',url:c.toDataURL(),expiresIn:300}
      }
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
        const request=JSON.parse(options.body)
        fixture.submissions.push(request)
        if(fixture.trackSkillTurn&&request.directSkill){
          const {skill,sourceName}=request.directSkill
          fixture.skillTurn={skill,sourceName,label:{'game-ui-layer-reconstruction':'游戏界面重建','character-layer-separation':'人物图层拆分'}[skill]}
        }
        fixture.keys??=[];fixture.keys.push(new Headers(options.headers).get('Idempotency-Key'))
        if(fixture.dropResponse){fixture.dropResponse=false;throw new TypeError('lost fixture response')}
        data={projectId:'project',canvasId:'canvas',conversationId:'thread',runId:'new-run'}
      }
      else if(path.endsWith('/continue/run')&&options?.method==='POST'){fixture.writes++;fixture.change('resuming');data={runId:'next'}}
      else if(path.endsWith('/conversations'))data={conversations:[conversation]}
      else if(path.endsWith('/runs/new-run/control')&&options?.method==='POST'&&fixture.skillTurn){
        const body=JSON.parse(options.body)
        fixture.skillControls??=[]
        fixture.skillControls.push({path,body})
        if(body.action==='pause')fixture.skillTurn.controlRequested='pause'
        if(body.action==='cancel'){
          fixture.skillTurn.cancelled=!fixture.skillTurn.expireOnCancel
          fixture.skillTurn.expired=fixture.skillTurn.expireOnCancel
          fixture.skillTurn.controlRequested=fixture.skillTurn.expired?'cancel':null
        }
      }
      else if(path.endsWith('/runs/run/control')){fixture.writes++;fixture.change('cancelled')}
      else if(path.endsWith('/conversations/thread')){
        fixture.reads++
        if(fixture.mode==='offline')throw new TypeError('offline')
        const complete=['image-delivery','done','artifact','r4-real','clarification','game-plan'].includes(fixture.mode), cancelled=fixture.mode==='cancelled'
        const failed=['failed','workflow-failed','partial-delivery'].includes(fixture.mode), paused=fixture.mode==='paused'
        const preview=['reply','cancelled','failed','workflow-failed'].includes(fixture.mode)?partial:null
        const savedPartial=fixture.mode==='failed'?partial+'继续保存的正文。'.repeat(1800)+'完整读取到结尾。':null
        const messages=[{id:'prompt',role:'user',kind:'prompt',content:prompt}]
        if(complete)messages.push({id:'final',runId:'run',role:'assistant',kind:fixture.mode==='clarification'?'clarification':'reply',
          ...(fixture.mode==='image-delivery'?{content:'已保存横版场景。',suggestedActions:[{label:'生成夜景',prompt:'把这幅场景改为夜景。'},{label:'讨论配色',prompt:'讨论这个场景的配色。'}]}:fixture.mode==='artifact'?{artifact:{type:'design',title:'盾牌设计文档',summary:'核心循环与反馈'},content:partial+'## 验收清单\\n\\n'+('完整段落。'.repeat(3000))+'保留结尾。'}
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
        data={conversation,messages,runs:[{id:'run',messageId:'prompt',jobState,failureReason:cancelled?'stream_timeout':null,workflowFailure:fixture.mode==='workflow-failed'?'partial':null,recovery,deliveries:fixture.mode==='image-delivery'?[{id:savedImage.id,kind:'image',name:savedImage.content.name,canvasObjectId:savedImage.id,materialId:material.id,...savedImage.size}]:complete||fixture.mode==='partial-delivery'?[{id:savedText.id,kind:'text',name:'废土设计'}]:[],steps:[],startedAt:past,completedAt:complete||cancelled||paused||failed?now:null}],invocations:[],progress:{version:1,runs:[{runId:'run',preview,partial:savedPartial,events}]}}
        if(fixture.deliveries){
          data.runs[0].deliveries=fixture.deliveries
          if(fixture.deliveries[0]?.kind==='text')messages[1].suggestedActions=[{label:'提取任务清单',prompt:'提取交付文本中的任务清单。'},{label:'检查遗漏',prompt:'检查交付文本遗漏的条件。'}]
        }
        if(fixture.skillTurn){
          const {label,skill,sourceName,finished,cancelled,expired,controlRequested}=fixture.skillTurn
          const runId='new-run'
          messages.push({id:'skill-message',role:'user',kind:'prompt',content:'执行「'+label+'」'})
          data.runs.push({id:runId,messageId:'skill-message',directSkill:{label,skill,sourceName},controlRequested,jobState:expired?'outcome_unknown':cancelled?'cancelled':finished?'completed':'running',
            steps:[{id:'skill-step',title:'执行 '+label,status:cancelled?'cancelled':finished?'succeeded':'running'}],startedAt:now,completedAt:finished||cancelled?now:null,
            deliveries:finished?[{id:'skill-version',kind:'asset-version',version:1,name:label,materialId:material.id,canvasObjectId:savedImage.id}]:[]})
          data.progress.runs.push({runId,events:[{id:'skill-step',type:'asset_skill.execute',at:now,status:finished?'succeeded':'pending'}]})
          if(finished)messages.push({id:'skill-reply',role:'assistant',kind:'reply',runId,content:'已保存1 个资产版本。',
            suggestedActions:[{label:'查看验收要点',prompt:'列出验收要点。'},{label:'讨论配色',prompt:'讨论配色。'}]})
        }
        if(fixture.mode==='game-plan'&&fixture.decomposeState){
          data.runs.push({id:'new-run',messageId:'convert',conversionSourceId:'final',jobState:fixture.decomposeState,steps:[],startedAt:now})
          if(fixture.decomposeState==='completed')data.convertedPlans={final:'converted-plan'}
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
}

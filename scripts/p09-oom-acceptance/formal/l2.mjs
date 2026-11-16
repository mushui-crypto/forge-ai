import assert from 'node:assert/strict'
import {existsSync,writeFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {until} from '../../lib/p09-c02-03-fixture.mjs'
import {snapshot,fingerprint} from '../window/snapshot.mjs'

export async function testL2(ctx){
  const {t,f,phase,log,task,leaf,run,brokerEvents,slots,executionId,pool,projectId,storage,s3,bucket,health,socket,read,modeFile,unit:decoderUnit,origin}=ctx
  await t.test('L2 stop ingress, fail closed, restore, and roll back API socket configuration', async()=>{
    const {owner}=f.actors
    const slot=id=>slots.find(row=>row.port_id===id).output_id
    const path=id=>f.root+'/workflows/executions/'+executionId+'/outputs/'+slot(id)+'/promote'
    const saved=await pool.query("SELECT result_snapshot FROM command_receipts WHERE project_id=$1 AND service='C02-04B-Promotion' AND idempotency_key=$2",[projectId,slot('admin-recovered')])
    const fixed=saved.rows[0].result_snapshot
    const fixedRoute=f.root+'/assets/'+fixed.asset.id+'/versions/'+fixed.version.id
    const old=await f.call(owner,fixedRoute)
    assert.equal(old.status,200)
    const other=await f.call(owner,'/api/v1/projects','POST',{name:'isolated foreign project'})
    assert.equal(other.status,201)
    const foreign=other.data.project.id
    const snap=()=>snapshot({pool,projectId,storage,s3,bucket})
    const cardSlots=['l2-card-normal','l2-card-stop','l2-card-config','l2-card-inflight']
    const cards=f.root+'/workflows/output-cards'
    const created=await f.call(owner,cards+'/workflow-items','POST',{
      name:'L2 synthetic Output Card',items:cardSlots.map(id=>({executionId,outputId:slot(id)}))
    })
    assert.equal(created.status,201,JSON.stringify(created.error))
    const card=cards+'/'+created.data.id
    const confirmed=await f.call(owner,card+'/versions','POST',{expectedDraftRevision:created.data.draftRevision})
    assert.equal(confirmed.status,201,JSON.stringify(confirmed.error))
    const cardRoute=id=>card+'/versions/1/items/'+slot(id)+'/promote'
    const cardCommand=id=>({id,key:randomUUID(),body:{name:id}})
    const cardPost=({id,key,body})=>f.call(owner,cardRoute(id),'POST',body,key)
    const normalCard=await cardPost(cardCommand('l2-card-normal'))
    assert.equal(normalCard.status,201,JSON.stringify(normalCard.error))
    log('l2.card.normal',{cardId:created.data.id,version:normalCard.data.versionId,http:normalCard.status})
    const cardAssetRoute=f.root+'/assets/'+normalCard.data.assetId+'/versions/'+normalCard.data.versionId
    const originalCardVersion=await f.call(owner,cardAssetRoute)
    assert.equal(originalCardVersion.status,200)
    const before=await snap()
    assert.ok(before.objects.length)
    await assert.rejects(pool.query('UPDATE asset_versions SET payload=payload WHERE id=$1',[fixed.version.id]),/immutable/i)
    log('l2.immutable',{version:fixed.version.id,http:old.status,update:'rejected',versions:before.digests.asset_versions})
    for(const [method,route] of [['GET',fixedRoute],['POST',path('l2-emergency')]]){
      const result=await f.call(owner,route.replace(projectId,foreign),method,
        method==='POST'?{name:'foreign',outputId:slot('l2-emergency')}:undefined)
      assert.equal(result.status,404)
      log('l2.scope',{method,http:result.status})
    }
    assert.deepEqual(await snap(),before)
    const dispatches=()=>brokerEvents().filter(row=>row.event==='promotion_dispatch').length
    const disabled=async(id,stage,command)=>{
      const before=await snap(), n=dispatches()
      const result=await f.call(owner,path(id),'POST',{name:id,outputId:slot(id)})
      assert.equal(result.status,503)
      assert.equal(result.error.code,'MEDIA_WORKER_UNAVAILABLE')
      const cardResult=await cardPost(command)
      assert.equal(cardResult.status,503)
      assert.equal(cardResult.error.code,'MEDIA_WORKER_UNAVAILABLE')
      assert.ok(cardResult.error.message)
      log('l2.card.disabled',{stage,caseId:command.id,key:command.key,body:command.body,http:cardResult.status,
        code:cardResult.error.code,message:cardResult.error.message,requestId:cardResult.headers.get('x-request-id')})
      assert.equal(dispatches(),n)
      assert.deepEqual(await snap(),before)
      assert.equal(await health(f.base),200)
      assert.deepEqual((await f.call(owner,fixedRoute)).data.version,old.data.version)
      assert.deepEqual((await f.call(owner,cardAssetRoute)).data.version,originalCardVersion.data.version)
      log('l2.disabled',{stage,http:result.status,code:result.error.code,requestId:result.headers.get('x-request-id'),
        unchanged:true,dispatches:n,health:200,fixedVersion:fixed.version.id,tables:before.digests,objects:before.objects})
    }
    const promoteText=async stage=>{
      const definition=await f.graph(['L2 synthetic text'],[])
      const canvas=await f.canvas(definition)
      const text=await f.call(owner,canvas.path,'POST',f.body(definition,canvas))
      assert.equal(text.status,202)
      const worker=await f.launch('worker')
      const textPath=f.root+'/workflows/executions/'+text.data.executionId
      await until(async()=> (await f.call(owner,textPath)).data?.execution.status==='succeeded','Text during ingress stop')
      await f.stop(worker)
      const outputs=await f.call(owner,textPath+'/outputs')
      const output=outputs.data.items.flatMap(row=>row.slots).find(row=>row.dataType==='text@1')
      assert.equal((await f.call(owner,textPath+'/outputs/'+output.outputId+'/promote','POST',
        {name:'text during image disable',outputId:output.outputId})).status,201)
      log('l2.text',{stage,executionId:text.data.executionId,status:'succeeded',promotion:201})
    }
    const confirmCardReplay=async command=>{
      const before=await snap(), dispatch=dispatches()
      const result=await cardPost(command)
      assert.equal(result.status,201,JSON.stringify(result.error))
      const after=await snap()
      assert.equal(dispatches(),dispatch+1)
      for(const table of ['asset_versions','command_receipts'])assert.equal(after.rows[table].length,before.rows[table].length+1)
      const replay=await cardPost(command)
      assert.equal(replay.status,201)
      assert.deepEqual(replay.data,result.data)
      assert.equal(dispatches(),dispatch+1)
      assert.deepEqual(await snap(),after)
      log('l2.card.restored',{caseId:command.id,key:command.key,body:command.body,http:result.status,
        replayHttp:replay.status,version:result.data.versionId,replayDispatches:0,tables:after.digests,objects:after.objects})
    }
    const unit='forge-media-promotion.service'
    const stopCommand=cardCommand('l2-card-stop')
    const configCommand=cardCommand('l2-card-config')
    assert.equal(existsSync(leaf),false)
    assert.equal(existsSync(task+'/isolation-latched'),false)
    run('systemctl','stop',unit)
    assert.equal(run('systemctl','show','-P','ActiveState',unit),'inactive')
    assert.equal(existsSync(socket),false)
    await disabled('l2-emergency','systemd ingress stopped',stopCommand)

    await promoteText('systemd ingress stopped')

    run('systemctl','start',unit)
    await until(()=>existsSync(socket),'restored ingress socket')
    const restored=await phase('l2-emergency','normal','Succeeded',201)
    await confirmCardReplay(stopCommand)
    const key=randomUUID()
    const rollbackBody={name:'l2-rollback',outputId:slot('l2-rollback')}
    const live=()=>f.children.findLast(child=>child.exitCode===null&&child.signalCode===null&&
      child.messages.some(message=>message.event==='ready'&&message.mode==='api'))
    await f.stop(live())
    await f.launch('api',null)
    await disabled('l2-rollback','API socket configuration absent',configCommand)
    await promoteText('API socket configuration absent')
    await f.stop(live())
    await f.launch('api')
    await confirmCardReplay(configCommand)
    const rolled=await f.call(owner,path('l2-rollback'),'POST',rollbackBody,key)
    assert.equal(rolled.status,201)
    const after=await snap(), n=dispatches()
    const replay=await f.call(owner,path('l2-rollback'),'POST',rollbackBody,key)
    const otherReplay=await f.call(owner,path('l2-emergency'),'POST',{name:'l2-emergency',outputId:slot('l2-emergency')},restored.key)
    assert.equal(replay.status,201)
    assert.equal(otherReplay.status,201)
    assert.equal(replay.data.version.id,rolled.data.version.id)
    assert.equal(otherReplay.data.version.id,restored.response.data.version.id)
    assert.equal(dispatches(),n)
    assert.deepEqual(await snap(),after)
    assert.deepEqual(after.objects,before.objects)
    assert.deepEqual((await f.call(owner,fixedRoute)).data.version,old.data.version)
    assert.equal(after.rows.agent_invocations.filter(row=>row.kind==='model').length,0)
    log('l2.rollback',{rolledBack:'restore original API socket configuration',versions:[rolled.data.version.id,replay.data.version.id],
      restoredVersion:otherReplay.data.version.id,replayDispatches:0,modelInvocations:0,tables:after.digests,objects:after.objects})
    await delay(10000)
    const command=cardCommand('l2-card-inflight')
    const requestId=randomUUID()
    const baseline=await snap(), dispatch=dispatches()
    const api=live()
    const apiEvents=()=>api.logs.split('\n').filter(line=>line.startsWith('{')).map(JSON.parse)
      .filter(row=>row.requestId===requestId)
    writeFileSync(modeFile,'hold')
    const result=fetch(f.base+cardRoute(command.id),{
      method:'POST',signal:AbortSignal.timeout(35000),
      headers:{origin,cookie:owner.cookie,'x-csrf-token':owner.csrfToken,'content-type':'application/json',
        'idempotency-key':command.key,'x-request-id':requestId},
      body:JSON.stringify(command.body)
    }).then(async response=>({http:response.status,code:(await response.json()).error?.code}))
    result.catch(()=>{})
    try{
      const started=await until(()=>{
        const dispatched=apiEvents().find(row=>row.event==='media.promotion.worker.dispatch')
        return dispatched&&existsSync(leaf+'/cgroup.procs')&&existsSync(task+'/result.jsonl')&&
          read(task+'/result.jsonl').includes('"event":"decoder"')&&
          brokerEvents().find(row=>row.taskId===dispatched.taskId&&row.event==='promotion_decoder_started')
      },'in-flight Output Card decoder running')
      assert.deepEqual(await snap(),baseline)
      const invocation=run('systemctl','show','-P','InvocationID',decoderUnit)
      assert.ok(invocation)
      const initiallyRunning=read(leaf+'/cgroup.procs')
      run('systemctl','stop',unit)
      assert.equal(existsSync(socket),false)
      const terminal=await result
      const brokerTerminal=await until(()=>brokerEvents()
        .find(row=>row.taskId===started.taskId&&row.event==='promotion_result'),'in-flight broker terminal',35000)
      await until(()=>!existsSync(leaf),'in-flight decoder exit',35000)
      const stopped=await snap()
      log('l2.inflight',{caseId:command.id,requestId,key:command.key,bodySha256:fingerprint(JSON.stringify(command.body)),
        taskId:started.taskId,invocation,pids:initiallyRunning,terminal,brokerTerminal,
        dispatches:dispatches()-dispatch,apiEvents:apiEvents().filter(row=>row.event?.startsWith('media.promotion.worker.')),
        taskRuns:stopped.rows.task_runs.map(row=>({id:row.id,status:row.status})),
        before:baseline.digests,after:stopped.digests,beforeObjects:baseline.objects,afterObjects:stopped.objects})
      assert.equal(terminal.http,503)
      assert.ok(['MEDIA_WORKER_UNAVAILABLE','MEDIA_WORKER_TIMEOUT'].includes(terminal.code))
      assert.equal(brokerTerminal.invocationId,invocation)
      assert.equal(brokerTerminal.classification,'Cancelled')
      assert.equal(dispatches(),dispatch+1)
      assert.deepEqual(stopped,baseline)
      assert.equal(await health(f.base),200)
      assert.deepEqual((await f.call(owner,fixedRoute)).data.version,old.data.version)
      assert.deepEqual((await f.call(owner,cardAssetRoute)).data.version,originalCardVersion.data.version)
      assert.equal(existsSync(task+'/isolation-latched'),false)
    }finally{
      writeFileSync(modeFile,'normal')
      run('systemctl','start',unit)
      await until(()=>existsSync(socket),'restored ingress after in-flight stop')
    }
    await confirmCardReplay(command)
    assert.equal((await snap()).rows.agent_invocations.filter(row=>row.kind==='model').length,0)
  })
}

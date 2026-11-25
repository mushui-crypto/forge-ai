import {createPostgresPool} from '../../server/src/persistence/postgres.ts'
import {ServerAgentRunner} from '../../server/src/modules/agent-runtime/runner.ts'
import {IdentityService} from '../../server/src/modules/identity/service.ts'
import {TokenBoxAdapter} from '../../server/src/modules/agent-runtime/tokenbox-adapter.ts'

process.once('message',async({connectionString,projectId,stage})=>{
  const pool=createPostgresPool(connectionString,{max:4})
  const wait=()=>new Promise(()=>{})
  const notify=()=>process.send('checkpoint')
  let injected=false
  const wrapped=new Proxy(pool,{get(target,key){
    if(key==='connect')return async()=>{
      const client=await target.connect()
      return new Proxy(client,{get(connection,field){
        if(field==='query')return async(...args)=>{
          const sql=String(args[0])
          const fault=stage==='fail_invocation'&&sql.startsWith('INSERT INTO agent_invocations')&&args[1]?.[5]==='succeeded'
            ||stage==='fail_reply'&&sql.startsWith('INSERT INTO agent_conversation_replies(')
            ||stage==='fail_status'&&args[1]?.[2]==='completed'&&sql.startsWith('UPDATE server_agent_jobs')
          if(fault&&!injected){
            injected=true
            process.send('fault')
            throw new Error('fixture persistence fault')
          }
          if((stage==='before'&&sql.startsWith('INSERT INTO agent_invocations'))||
             (stage==='result'&&sql.startsWith('INSERT INTO agent_invocations')&&args[1]?.[5]==='succeeded')||
             (stage==='reply'&&sql.startsWith('INSERT INTO agent_conversation_replies('))){
            notify()
            return wait()
          }
          return connection.query(...args)
        }
        const value=connection[field]
        return typeof value==='function'?value.bind(connection):value
      }})
    }
    const value=target[key]
    return typeof value==='function'?value.bind(target):value
  }})
  const env={FORGE_AI_ENABLED:'true',TOKENBOX_BASE_URL:'https://fixture.invalid',TOKENBOX_LLM_API_KEY:'fixture-key',TOKENBOX_LLM_MODEL_ID:'fixture-model'}
  const provider=new TokenBoxAdapter(env,async()=>{
    process.send('dispatch')
    if(stage==='dispatched'){notify();return wait()}
    const head='{"answerMode":"reply","answerText":"公开片段'
    const tail='","contextUpdate":{"description":null,"visualStyle":null,"constraints":null},"steps":[]}'
    const frame='data: '+JSON.stringify({choices:[{delta:{content:head+(stage==='partial'?'':tail)}}]})+'\n\n'
    return new Response(new ReadableStream({start(controller){
      controller.enqueue(new TextEncoder().encode(frame+(stage==='partial'?'':'data: [DONE]\n\n')))
      if(stage!=='partial')controller.close()
    }}))
  })
  const config={environment:'test',sessionTtlSeconds:3600,sessionIdleSeconds:1800}
  try{await new ServerAgentRunner(wrapped,new IdentityService(wrapped,config),{provider,environment:'test'}).runOnce(projectId)}
  finally{await pool.end();process.disconnect()}
})

// Test-only IPC composition of the existing Runtime; never selectable through HTTP.
import {createPostgresPool} from '../../server/src/persistence/postgres.ts'
import {WorkflowScheduler} from '../../server/src/modules/workflow-runtime/scheduler.ts'
import {NodeExecutorRegistry} from '../../server/src/modules/workflow-runtime/executor.ts'
import {createNodeRegistry} from '../../src/infrastructure/repository/workflow-node-registry.ts'
import {S3StorageAdapter} from '../../server/src/modules/storage/provider.ts'
import sharp from 'sharp'
if(process.env.NODE_ENV!=='test'||!process.send)throw Error('Test IPC only')
process.once('message',async({databaseUrl,projectId,manifest,storage,point,workerId})=>{
 const url=new URL(databaseUrl)
 if(!['localhost','127.0.0.1'].includes(url.hostname)||url.port!=='54330'||!/^\/forge_r1_[a-f0-9]{32}$/.test(url.pathname))throw Error('Owned DB required')
 const pool=createPostgresPool(databaseUrl),provider=new S3StorageAdapter(storage)
 const checkpoint=async event=>{if(event!==point)return;process.send({event:'checkpoint',point,pid:process.pid});await new Promise(()=>{})}
 const bytes=await Promise.all(['png','jpeg'].map(format=>sharp({create:{width:2,height:3,channels:3,background:'red'}})[format]().toBuffer()))
 const executor={type:manifest.typeId,nodeSchemaVersion:1,registryVersion:manifest.registryVersion,executorId:manifest.executorId,executorVersion:manifest.adapterVersion,inputSchema:manifest.inputs,outputSchema:manifest.outputs,execute:async context=>{
   await pool.query("INSERT INTO d1_media_evidence(execution_id,event,pid) VALUES($1,'execute',$2)",[context.executionId,process.pid])
   await checkpoint('after-execute-before-freeze')
   return{outputs:{png:null,jpeg:null},media:bytes.map((bytes,i)=>({portId:i?'jpeg':'png',itemIndex:0,bytes,mediaType:i?'image/jpeg':'image/png'}))}
 }}
 let reads=0
 const worker=new WorkflowScheduler(pool,{workerId,leaseSeconds:1,heartbeatMs:100,executors:new NodeExecutorRegistry(createNodeRegistry([manifest]).value,[executor]),outputStorage:{
   putObject:async(...args)=>{await checkpoint('before-put');return provider.putObject(...args)},
   readObject:async(...args)=>{const bytes=await provider.readObject(...args);reads++;if(reads===2)await checkpoint('after-last-get');return bytes}
 }})
 const commit=worker.state.commit.bind(worker.state)
 worker.state.commit=async(...args)=>{await checkpoint('before-commit');await commit(...args);await checkpoint('after-commit')}
 try{await worker.runOnce(projectId);process.send({event:'done'})}catch(error){process.send({event:'failure',message:error.message})}finally{provider.close();await pool.end();process.disconnect()}
})

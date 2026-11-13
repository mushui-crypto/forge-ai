// Owned test DB/object only. Never loaded by the API or production Worker.
import {createPostgresPool} from '../../server/src/persistence/postgres.ts'
import {S3StorageAdapter} from '../../server/src/modules/storage/provider.ts'
import {cleanupRetainedOutput} from '../../server/src/modules/workflow-runtime/output-cleanup.ts'
if(process.env.NODE_ENV!=='test'||!process.send)throw Error('IPC test child required')
process.once('message',async({databaseUrl,operationId,storage,point})=>{
 const url=new URL(databaseUrl)
 if(!['localhost','127.0.0.1'].includes(url.hostname)||url.port!=='54330'||!/^\/forge_r1_[a-f0-9]{32}$/.test(url.pathname))throw Error('Owned local database required')
 const pool=createPostgresPool(databaseUrl),provider=new S3StorageAdapter(storage)
 try{
   await cleanupRetainedOutput(pool,{delete:async key=>{
     if(point==='after-delete')await provider.delete(key)
     process.send({event:'checkpoint',point,pid:process.pid})
     await new Promise(()=>{}) // Parent sends real OS SIGKILL at this precise boundary.
   }},operationId)
   process.send({event:'unexpected-completion'})
 }catch{process.send({event:'failure'})}
})

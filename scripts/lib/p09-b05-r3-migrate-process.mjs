import { createPostgresPool, migratePostgres } from '../../server/src/persistence/postgres.ts'
if(process.env.NODE_ENV!=='test'||process.env.FORGE_R3_TEST!=='1'||!process.send)throw new Error('Explicit isolated R3 child required')
let release
const barrier=new Promise(r=>{release=r})
process.on('message',m=>{if(m.command==='release')release()})
process.once('message',async m=>{
  let pool
  try {
    const url=new URL(m.databaseUrl)
    if(url.hostname!=='127.0.0.1'||url.pathname!=='/concurrent'||!m.nonce)throw new Error('Invalid R3 migration database')
    pool=createPostgresPool(m.databaseUrl,{max:1,connectionTimeoutMillis:1000})
    const connect=pool.connect.bind(pool)
    const observed={connect:async()=>{
      const client=await connect(),query=client.query.bind(client)
      client.query=async(sql,...args)=>{
        const result=await query(sql,...args)
        if(sql==='SELECT pg_advisory_lock($1)'){
          process.send({event:'locked',pid:process.pid,nonce:m.nonce,backendPid:(await query('SELECT pg_backend_pid() pid')).rows[0].pid})
          if(m.hold)await barrier
        }
        return result
      }
      return client
    }}
    process.send({event:'started',pid:process.pid,nonce:m.nonce})
    await migratePostgres(observed)
    process.send({event:'done',pid:process.pid,nonce:m.nonce})
  }catch(e){process.send({event:'error',pid:process.pid,code:e.code??e.name,nonce:m.nonce});process.exitCode=1}
  finally{await pool?.end();process.disconnect()}
})

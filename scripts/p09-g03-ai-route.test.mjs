import assert from 'node:assert/strict'
import test from 'node:test'
import {once} from 'node:events'
import {createForgeServer} from '../server/src/index.ts'
import {loadServerConfig} from '../server/src/config/env.ts'

for(const apiOnly of [false,true]){
  test(`legacy AI routes are closed (apiOnly=${apiOnly})`,async()=>{
    const config=loadServerConfig({NODE_ENV:'production',CORS_ORIGINS:'https://forge.invalid'},apiOnly?['--api-only']:[])
    const request=globalThis.fetch
    let providerCalls=0
    globalThis.fetch=async()=>{
      providerCalls++
      throw new Error('Unexpected upstream fetch')
    }
    const server=createForgeServer(config)
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    try{
      const base=`http://127.0.0.1:${server.address().port}`
      for(const route of ['status','models','usage','chat','structured','image']){
        const response=await request(`${base}/api/ai/${route}`,['chat','structured','image'].includes(route)?{
          method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({projectId:'fixture',prompt:'fixture'})
        }:undefined)
        assert.equal(response.status,404,route)
        const body=await response.json()
        assert.equal(body.error.code,'NOT_FOUND')
        assert.equal(body.data,null)
      }
      assert.equal(providerCalls,0)
    }finally{
      globalThis.fetch=request
      await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()))
    }
  })
}

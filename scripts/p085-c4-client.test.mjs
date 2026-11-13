import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientError, createApiClient } from '../src/api/client.ts'

test('C4 mutation client adds CSRF and reuses idempotency keys after retryable transport failures',async()=>{
  const previous=globalThis.document
  globalThis.document={cookie:'forge_csrf=csrf-token'}
  const headers=[];let count=0
  const client=createApiClient({fetcher:async(_url,init)=>{count++;headers.push(init.headers);if(count===1)throw new TypeError('network disconnected');return new Response(JSON.stringify({data:{id:'project-1'},error:null,meta:{requestId:'c4-client'}}),{status:201,headers:{'content-type':'application/json'}})}})
  try{
    await assert.rejects(client.post('/api/v1/projects',{name:'Retry-safe'}),error=>error instanceof ApiClientError&&error.retryable)
    assert.deepEqual(await client.post('/api/v1/projects',{name:'Retry-safe'}),{id:'project-1'})
    assert.equal(headers[0]['x-csrf-token'],'csrf-token')
    assert.equal(headers[0]['Idempotency-Key'],headers[1]['Idempotency-Key'])
  }finally{if(previous===undefined)delete globalThis.document;else globalThis.document=previous}
})

test('C1 login and registration do not require a pre-existing CSRF cookie',async()=>{
  const previous=globalThis.document;globalThis.document={cookie:''};let requestHeaders
  const client=createApiClient({fetcher:async(_url,init)=>{requestHeaders=init.headers;return new Response(JSON.stringify({data:{user:{id:'user-1'}},error:null,meta:{requestId:'auth'}}),{status:201,headers:{'content-type':'application/json'}})}})
  try{await client.post('/api/v1/auth/register',{email:'test@example.com',password:'safe'});assert.equal(requestHeaders['x-csrf-token'],undefined)}finally{if(previous===undefined)delete globalThis.document;else globalThis.document=previous}
})

test('a PNG/JPEG write can override its deadline without changing the default',async()=>{
  const deadlines=[],original=AbortSignal.timeout
  const previous=Object.getOwnPropertyDescriptor(globalThis,'document')
  Object.defineProperty(globalThis,'document',{configurable:true,value:{cookie:'forge_csrf=test'}})
  AbortSignal.timeout=ms=>{deadlines.push(ms);return original(ms)}
  try{
    const client=createApiClient({fetcher:async()=>Response.json({data:{},error:null,meta:{requestId:'timeout-scope'}})})
    const path='/api/v1/projects/p/workflows/executions/e/outputs/o/promote'
    await client.post(path,{outputId:'o',name:'PNG'},undefined,{timeoutMs:60_000})
    await client.post(path,{outputId:'text',name:'Text'})
    await client.get('/api/v1/health')
    assert.deepEqual(deadlines,[60_000,15_000,15_000])
  }finally{
    AbortSignal.timeout=original
    if(previous)Object.defineProperty(globalThis,'document',previous)
    else delete globalThis.document
  }
})

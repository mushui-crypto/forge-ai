import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {S3Client,PutBucketCorsCommand} from '@aws-sdk/client-s3'
import {loadServerConfig} from '../server/src/config/env.ts'
import {createStorageProviderFromEnvironment} from '../server/src/modules/storage/provider.ts'
import {createApiHandler} from '../server/src/api/router.ts'
import {readFileSync} from 'node:fs'

test('HTTP and bucket CORS use the resolved origin set',async()=>{
 const original={...process.env},send=S3Client.prototype.send
 try{
 Object.assign(process.env,{FORGE_S3_ENDPOINT:'http://127.0.0.1:1',FORGE_S3_BUCKET:'fixture',FORGE_S3_ACCESS_KEY_ID:'fixture',FORGE_S3_SECRET_ACCESS_KEY:'fixture'})
 let captured
 S3Client.prototype.send=async function(command){if(command instanceof PutBucketCorsCommand)captured=command.input;return {}}
 for(const value of [undefined,'   ','https://one.example',' https://one.example, https://two.example ']){
 const config=loadServerConfig({NODE_ENV:'test',CORS_ORIGINS:value},[])
 if(value===undefined)delete process.env.CORS_ORIGINS;else process.env.CORS_ORIGINS=value
 process.env.NODE_ENV='test'
 const defaultStorage=createStorageProviderFromEnvironment();await defaultStorage.ensureBucket();defaultStorage.close()
 assert.deepEqual(captured.CORSConfiguration.CORSRules[0].AllowedOrigins,[...config.corsOrigins])
 process.env.CORS_ORIGINS='https://conflicting.example'
 const storage=createStorageProviderFromEnvironment(config.corsOrigins)
 await storage.ensureBucket();storage.close()
 assert.deepEqual(captured.CORSConfiguration.CORSRules[0].AllowedOrigins,[...config.corsOrigins])
 const handler=createApiHandler(config),server=createServer((req,res)=>{void handler(req,res)})
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 try{for(const origin of config.corsOrigins){const response=await fetch(`http://127.0.0.1:${server.address().port}/api/v1/health`,{headers:{origin}});await response.text();assert.equal(response.headers.get('access-control-allow-origin'),origin)}}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
 }
 for(const value of [undefined,'','   ']){assert.throws(()=>loadServerConfig({NODE_ENV:'production',CORS_ORIGINS:value},[]),/CORS_ORIGINS/);process.env.NODE_ENV='production';if(value===undefined)delete process.env.CORS_ORIGINS;else process.env.CORS_ORIGINS=value;assert.throws(()=>createStorageProviderFromEnvironment(),/CORS_ORIGINS/)}
 for(const value of ['*','https://one.example/path','https://user:password@one.example'])assert.throws(()=>loadServerConfig({CORS_ORIGINS:value},[]),/CORS_ORIGINS/)
 }finally{S3Client.prototype.send=send;for(const key of Object.keys(process.env))if(!(key in original))delete process.env[key];Object.assign(process.env,original)}
})
test('storage does not duplicate comma parsing or development defaults',()=>{
 const source=readFileSync(new URL('../server/src/modules/storage/provider.ts',import.meta.url),'utf8')
 assert.doesNotMatch(source,/localhost:5173|split\(.*,/)
 assert.match(source,/allowedOrigins \?\? parseOrigins/)
})

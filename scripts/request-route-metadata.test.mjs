import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:http'
import { createApiHandler } from '../server/src/api/router.ts'
import { handleProjectResources } from '../server/src/api/resource-handler.ts'

test('real HTTP logging keeps correlation and isolates concurrent request routes', async () => {
 const config={corsOrigins:new Set(),maxBodyBytes:32,environment:'test',sessionTtlSeconds:3600,sessionIdleSeconds:3600,loginFailureLimit:5,loginFailureWindowSeconds:60,registrationEnabled:false}
 const handler=createApiHandler(config),decodeHandler=createApiHandler(config,{}),logs=[],previous=console.info
 console.info=value=>logs.push(JSON.parse(value))
 const server=createServer((req,res)=>{(req.url.includes('%ZZ')?decodeHandler:handler)(req,res).catch(error=>{res.statusCode=500;res.end(error.name)})})
 try {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const cases=[
   ['/api/v1/health',{},200,'/api/v1/health'],
   ['/api/v1/unknown/PRIVATE_PATH?token=QUERY_SECRET',{},404,'unmatched'],
   ['/api/v1/projects/PRIVATE_PROJECT/assets/PRIVATE_ASSET',{},503,'business-storage'],
   ['/api/v1/projects/PRIVATE_PROJECT/assets/PRIVATE_ASSET',{origin:'https://denied.invalid'},403,'cors'],
   ['/api/v1/projects/PRIVATE_PROJECT/agent-traces/runs/PRIVATE_TRACE',{},503,'/api/v1/projects/:projectId/agent-traces'],
   ['/api/v1/auth/site-admin/agent-traces/PRIVATE_TRACE',{},503,'/api/v1/auth/site-admin/agent-traces'],
   ['/api/v1/projects/%ZZ/assets/PRIVATE_ASSET',{},503,'business-decode'],
  ]
  await Promise.all(cases.map(async ([path,extra,status,route],i)=>{
   const requestId='fixture-'+i
   const response=await fetch(`http://127.0.0.1:${server.address().port}${path}`,{headers:{cookie:'forge_session=COOKIE_SECRET',authorization:'Bearer AUTH_SECRET','x-request-id':requestId,...extra}})
   assert.equal(response.status,status);assert.equal(response.headers.get('x-request-id'),requestId)
   const body=await response.json();assert.equal(body.meta.requestId,requestId)
   const log=logs.find(row=>row.requestId===requestId)
   assert.equal(log.route,route);assert.equal(log.status,status);assert.equal(log.method,'GET')
   assert.ok(Number.isFinite(log.durationMs));assert.ok(log.durationMs>=0)
  }))
  assert.equal(logs.length,cases.length)
  assert.doesNotMatch(JSON.stringify(logs),/PRIVATE_|QUERY_SECRET|COOKIE_SECRET|AUTH_SECRET|%ZZ/)
 } finally {console.info=previous;await new Promise(resolve=>server.close(resolve))}
})

test('actual resource match records template before a known failure, and unknown resets it',async()=>{
 const routes=[]
 const request={request:{},path:'/api/v1/projects/PRIVATE_PROJECT/assets/PRIVATE_ASSET',method:'GET',tail:['assets','PRIVATE_ASSET'],body:{},projectId:'PRIVATE_PROJECT',actor:{userId:'fixture'},key:undefined}
 const capabilities={read:async()=>{throw new Error('fixture service failure')}}
 await assert.rejects(handleProjectResources(request,capabilities,route=>routes.push(route)),/fixture service failure/)
 assert.deepEqual(routes,['/api/v1/projects/:projectId/assets/:assetId'])
 const result=await handleProjectResources({...request,tail:['assets','PRIVATE_ASSET','unknown']},capabilities,route=>routes.push(route))
 assert.equal(result.matched,false);assert.equal(routes.at(-1),'unmatched')
})

test('log sink consumes metadata without reading URL',async()=>{
 const {readFile}=await import('node:fs/promises')
 const source=await readFile(new URL('../server/src/api/router.ts',import.meta.url),'utf8')
 const sink=source.slice(source.indexOf('function logRequest('))
 assert.doesNotMatch(sink,/request\.url|pathname|new URL/)
 assert.match(sink,/route: string/)
})

test('authenticated real HTTP matched routes retain templates across failures',async t=>{
 const {IdentityService,IdentityError}=await import('../server/src/modules/identity/service.ts')
 const {ServerModeService}=await import('../server/src/modules/server-mode/service.ts')
 t.mock.method(ServerModeService.prototype,'projectAssetSummary',async()=>({total:0,items:[]}))
 const {AuthorizationService}=await import('../server/src/modules/authorization/service.ts')
 let signedIn=true,deny=false
 const session={id:'fixture-session',userId:'fixture-user',user:{id:'fixture-user',email:'fixture@example.test'},csrfToken:'csrf',expiresAt:new Date(Date.now()+60000).toISOString()}
 t.mock.method(IdentityService.prototype,'authenticate',async()=>signedIn?session:null)
 t.mock.method(IdentityService.prototype,'lockActiveSession',async()=>{})
 t.mock.method(IdentityService.prototype,'verifyCsrf',()=>true)
 t.mock.method(IdentityService.prototype,'login',async()=>{throw new IdentityError('CONFLICT','fixture conflict',409)})
 t.mock.method(IdentityService.prototype,'listSessions',async()=>{throw new Error('fixture storage failure')})
 t.mock.method(AuthorizationService.prototype,'authorizeProject',async()=>{if(deny)throw new IdentityError('NOT_FOUND','fixture denial',404);return 'owner'})
 const client={query:async()=>({rows:[],rowCount:0}),release:()=>{}},pool={query:client.query,connect:async()=>client}
 const config={corsOrigins:new Set(['http://fixture.test']),maxBodyBytes:1024,environment:'test',sessionTtlSeconds:3600,sessionIdleSeconds:3600,loginFailureLimit:5,loginFailureWindowSeconds:60,registrationEnabled:false}
 const handler=createApiHandler(config,pool),logs=[]
 t.mock.method(console,'info',value=>logs.push(JSON.parse(value)))
 t.mock.method(console,'error',()=>{})
 const server=createServer((req,res)=>{handler(req,res).catch(error=>{res.statusCode=500;res.end(error.name)})})
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 try{
  const cases=[
   ['GET','/auth/me',200,'/api/v1/auth/me',true,false],
   ['GET','/auth/me',401,'/api/v1/auth/me',false,false],
   ['GET','/auth/site-admin',403,'/api/v1/auth/site-admin',true,false],
   ['POST','/auth/login',409,'/api/v1/auth/login',true,false],
   ['GET','/auth/sessions',503,'/api/v1/auth/sessions',true,false],
   ['GET','/projects/PRIVATE_PROJECT/production-plans/PRIVATE_PLAN/proposals/PRIVATE_PROPOSAL/review',404,'/api/v1/projects/:projectId/production-plans/:planId/proposals/:proposalId/review',true,true],
   ['GET','/projects/PRIVATE_PROJECT/assets/summary',200,'/api/v1/projects/:projectId/assets/summary',true,false],
   ['GET','/projects/PRIVATE_PROJECT/workflows/output-cards/PRIVATE_CARD',404,'/api/v1/projects/:projectId/workflows/output-cards/:cardId',true,false],
   ['GET','/projects/PRIVATE_PROJECT/assets/PRIVATE_ASSET',404,'/api/v1/projects/:projectId/assets/:assetId',true,true],
  ]
  for(const [method,path,status,route,authenticated,denied] of cases){
   signedIn=authenticated;deny=denied
   const response=await fetch(`http://127.0.0.1:${server.address().port}/api/v1${path}?token=QUERY_SECRET`,{method,headers:{origin:'http://fixture.test',cookie:'forge_session=COOKIE_SECRET; forge_csrf=csrf',authorization:'Bearer AUTH_SECRET','x-csrf-token':'csrf','idempotency-key':'fixture-key','x-request-id':'fixture-auth'}})
   await response.text();assert.equal(response.status,status,path);assert.equal(logs.at(-1).route,route,path)
  }
  assert.doesNotMatch(JSON.stringify(logs),/PRIVATE_|QUERY_SECRET|COOKIE_SECRET|AUTH_SECRET/)
 }finally{await new Promise(resolve=>server.close(resolve))}
})

test('route metadata is literal-only and inline dispatch branches declare metadata',async()=>{
 const {readFile}=await import('node:fs/promises'),ts=(await import('typescript')).default
 for(const file of ['router.ts','business-router.ts','resource-handler.ts','canvas-output-handler.ts','project-agent-trace.ts','site-agent-trace.ts']){
  const source=await readFile(new URL('../server/src/api/'+file,import.meta.url),'utf8'),tree=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true)
  assert.doesNotMatch(source,/business-route-pending/)
  const safe=node=>ts.isParenthesizedExpression(node)&&safe(node.expression)||ts.isStringLiteral(node)||ts.isConditionalExpression(node)&&safe(node.whenTrue)&&safe(node.whenFalse)||ts.isIdentifier(node)&&['traceRoute','siteTracePath'].includes(node.text)
  function visit(node){
   if(ts.isCallExpression(node)&&node.expression.getText(tree)==='recordRoute')assert.ok(safe(node.arguments[0]),file+': '+node.getText(tree))
   if(file==='business-router.ts'&&ts.isIfStatement(node)&&node.expression.getText(tree).startsWith('tail[0]')){
    const body=node.thenStatement.getText(tree)
    assert.match(body,/^\{\s*recordRoute\(/,node.expression.getText(tree))
   }
   ts.forEachChild(node,visit)
  }
  visit(tree)
 }
})

test('membership malformed JSON and content type record parse phase before authentication',async t=>{
 const {IdentityService}=await import('../server/src/modules/identity/service.ts')
 let authCalls=0
 t.mock.method(IdentityService.prototype,'authenticate',async()=>{authCalls++;throw Error('authentication must not precede parse failure')})
 const logs=[];t.mock.method(console,'info',value=>logs.push(JSON.parse(value)))
 const config={corsOrigins:new Set(),maxBodyBytes:1024,environment:'test',sessionTtlSeconds:3600,sessionIdleSeconds:3600,loginFailureLimit:5,loginFailureWindowSeconds:60,registrationEnabled:false}
 const handler=createApiHandler(config,{}),server=createServer((req,res)=>{handler(req,res).catch(error=>{res.statusCode=500;res.end(error.name)})})
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 try{
  for(const [contentType,body,status] of [['application/json','{',400],['text/plain','BODY_SECRET',415],['application/json','[]',400]]){
   const response=await fetch(`http://127.0.0.1:${server.address().port}/api/v1/projects?token=QUERY_SECRET`,{method:'POST',body,headers:{'content-type':contentType,'x-request-id':'parse-fixture',cookie:'forge_session=COOKIE_SECRET',authorization:'Bearer AUTH_SECRET'}})
   const envelope=await response.json()
   assert.equal(response.status,status);assert.equal(envelope.error.code,'VALIDATION');assert.equal(envelope.meta.requestId,'parse-fixture')
   assert.equal(logs.at(-1).route,'body-parse');assert.equal(logs.at(-1).status,status)
  }
  assert.equal(authCalls,0);assert.doesNotMatch(JSON.stringify(logs),/BODY_SECRET|QUERY_SECRET|COOKIE_SECRET|AUTH_SECRET/)
 }finally{await new Promise(resolve=>server.close(resolve))}
})

test('auth, business and membership accept only object bodies and preserve parse error metadata', async t => {
  const { IdentityService, IdentityError } = await import('../server/src/modules/identity/service.ts')
  const credentials = []
  t.mock.method(IdentityService.prototype, 'login', async (email, password) => {
    credentials.push([email, password])
    throw new IdentityError('CONFLICT', 'Fixture received the login fields.', 409)
  })
  const config = { corsOrigins: new Set(['http://fixture.test']), maxBodyBytes: 1024, environment: 'test' }
  const handler = createApiHandler(config, {})
  const logs = []
  t.mock.method(console, 'info', value => logs.push(JSON.parse(value)))
  const server = createServer(handler)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    for (const path of ['/auth/login', '/projects/example/tasks', '/projects']) {
      for (const [body, type, status] of [
        ['{}', 'text/plain', 415], ['{', 'application/json', 400],
        ['[]', 'application/json', 400], ['null', 'application/json', 400], ['1', 'application/json', 400],
        ['  ', 'text/plain', null], ['{"email":"fixture@example.test","password":"fixture"}', 'Application/JSON; charset=utf-8', null],
      ]) {
        const requestId = 'parser-' + logs.length
        const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1' + path, {
          method: 'POST', headers: { origin: 'http://fixture.test', 'content-type': type, 'x-request-id': requestId }, body,
        })
        const envelope = await response.json()
        assert.equal(envelope.meta.requestId, requestId)
        const log = logs.find(entry => entry.requestId === requestId)
        if (status === null) {
          assert.ok(log.route !== 'body-parse', path)
        } else {
          assert.equal(response.status, status, path)
          assert.equal(log.route, 'body-parse')
          assert.equal(envelope.error.code, 'VALIDATION')
          assert.equal(envelope.error.message, status === 415 ? 'A JSON request body is required.' : 'Request body must be a valid JSON object.')
        }
      }
    }
    assert.deepEqual(credentials, [[undefined, undefined], ['fixture@example.test', 'fixture']])
  } finally { await new Promise(resolve => server.close(resolve)) }
})

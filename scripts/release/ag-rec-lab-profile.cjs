const {channel}=require('node:diagnostics_channel')
const {AsyncLocalStorage}=require('node:async_hooks')
const {Server}=require('node:http')
const {monitorEventLoopDelay,performance}=require('node:perf_hooks')
const {Client,Pool}=require('/app/node_modules/pg')
const histogram=monitorEventLoopDelay({resolution:10})
histogram.enable()
const requests=new WeakMap(),scope=new AsyncLocalStorage(),pools=new Set()
const emit=Server.prototype.emit, query=Client.prototype.query, connect=Pool.prototype.connect
Server.prototype.emit=function(event,...args){
 if(event!=='request')return emit.call(this,event,...args)
 const stats={at:performance.now(),queries:0,queryMs:0,slowestMs:0}
 requests.set(args[0],stats)
 return scope.run(stats,()=>emit.call(this,event,...args))
}
Pool.prototype.connect=function(...args){pools.add(this);return connect.apply(this,args)}
Client.prototype.query=function(...args){
 const stats=scope.getStore()
 if(!stats)return query.apply(this,args)
 const at=performance.now()
 const done=()=>{const ms=performance.now()-at;stats.queries++;stats.queryMs+=ms;stats.slowestMs=Math.max(ms,stats.slowestMs)}
 const callback=args.at(-1)
 if(typeof callback==='function'){
   args[args.length-1]=function(...result){done();return callback.apply(this,result)}
   return query.apply(this,args)
 }
 const result=query.apply(this,args)
 if(result?.then)return result.finally(done)
 return result
}
channel('http.server.response.finish').subscribe(({request,response})=>{
 if(!request.url.startsWith('/api/'))return
 const stats=requests.get(request)
 if(!stats)return
 console.log(JSON.stringify({sample:'api',id:response.getHeader('x-request-id'),ms:performance.now()-stats.at,queries:stats.queries,queryMs:stats.queryMs,slowestMs:stats.slowestMs,loopP99ms:histogram.percentile(99)/1e6,pools:[...pools].map(p=>({total:p.totalCount,idle:p.idleCount,waiting:p.waitingCount}))}))
})

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

export type KnowledgeOperation='search'|'read'|'related'|'status'
export type KnowledgeSource='obsidian'|'gameresearch'|'both'
export type KnowledgeRequest={operation:KnowledgeOperation;source?:KnowledgeSource;query?:string;path?:string;kind?:string;limit?:number}
export type KnowledgeDocument={title:string;path:string;content?:string;snippet?:string;source:string;sourceKey:'obsidian'|'gameresearch';updatedAt:string|null}
export type KnowledgeSourceStatus={available:boolean;reason?:'NOT_CONFIGURED'|'NOT_FOUND'|'READER_UNAVAILABLE';documentCount?:number}
export type KnowledgeResponse={ok:true;operation:'search'|'read'|'related';documents:KnowledgeDocument[]}|{ok:true;operation:'status';sources:{obsidian:KnowledgeSourceStatus;gameresearch:KnowledgeSourceStatus}}|{ok:false;code:'UNAVAILABLE'|'TIMEOUT'|'INVALID_RESPONSE'|'REJECTED';message:string}
type AdapterOptions={provider?:'local'|'ssh';host?:string;remoteCommand?:string;localBridge?:string;timeoutMs?:number;maxOutputBytes?:number;spawnProcess?:typeof spawn}

const fixedRemoteCommand='python3 "/Users/moss/.local/libexec/forge-game-knowledge-bridge.py"'
const fixedLocalBridge=fileURLToPath(new URL('../../../../scripts/forge-game-knowledge-bridge.py',import.meta.url))
const validPath=(value:string)=>!value.startsWith('/')&&!value.split('/').some(part=>!part||part==='.'||part==='..'||part.startsWith('.'))
const safeText=(value:unknown,max:number)=>typeof value==='string'?value.slice(0,max):''

export function validateKnowledgeRequest(input:KnowledgeRequest):KnowledgeRequest {
  if(!input||!['search','read','related','status'].includes(input.operation))throw new Error('REJECTED')
  const source=input.source??'gameresearch'
  if(!['obsidian','gameresearch','both'].includes(source))throw new Error('REJECTED')
  if(input.operation==='status')return{operation:'status'}
  if(input.operation==='read'){
    if(source==='both'||typeof input.path!=='string'||input.path.length>500||!validPath(input.path)||!input.path.endsWith('.md'))throw new Error('REJECTED')
    return{operation:'read',source,path:input.path}
  }
  if(typeof input.query!=='string'||!input.query.trim()||input.query.length>240)throw new Error('REJECTED')
  const limit=input.limit??(input.operation==='related'?5:8)
  if(!Number.isInteger(limit)||limit<1||limit>10)throw new Error('REJECTED')
  if(input.kind!==undefined&&(!['理论卡片','验证记录','覆盖度报告','报告','主控'].includes(input.kind)))throw new Error('REJECTED')
  return{operation:input.operation,source,query:input.query.trim(),limit,...(input.kind?{kind:input.kind}:{})}
}

export class KnowledgeAdapter {
  private readonly host:string
  private readonly remoteCommand:string
  private readonly provider:'local'|'ssh'
  private readonly localBridge:string
  private readonly timeoutMs:number
  private readonly maxOutputBytes:number
  private readonly spawnProcess:typeof spawn
  constructor(options:AdapterOptions={}){
    this.provider=options.provider??(process.env.FORGE_KNOWLEDGE_PROVIDER==='ssh'?'ssh':'local')
    this.host=options.host??process.env.FORGE_KNOWLEDGE_SSH_HOST??'moss-mac-mini'
    this.remoteCommand=options.remoteCommand??fixedRemoteCommand
    this.localBridge=options.localBridge??fixedLocalBridge
    this.timeoutMs=options.timeoutMs??8000;this.maxOutputBytes=options.maxOutputBytes??1_500_000;this.spawnProcess=options.spawnProcess??spawn
    if(this.remoteCommand!==fixedRemoteCommand)throw new Error('Knowledge remote command is fixed.')
    if(this.localBridge!==fixedLocalBridge)throw new Error('Knowledge local bridge is fixed.')
  }
  async call(input:KnowledgeRequest):Promise<KnowledgeResponse>{
    let request:KnowledgeRequest
    try{request=validateKnowledgeRequest(input)}catch{return{ok:false,code:'REJECTED',message:'Knowledge request is outside the allowed operation or limits.'}}
    return new Promise(resolve=>{
      let stdout='',stderr='',settled=false
      let child:ReturnType<typeof spawn>
      try{
        const command=this.provider==='ssh'?'ssh':'/usr/bin/python3'
        const args=this.provider==='ssh'?['-T','-o','BatchMode=yes','-o','ConnectTimeout=5','--',this.host,this.remoteCommand]:[this.localBridge]
        const env:NodeJS.ProcessEnv={PATH:process.env.PATH??'/usr/bin:/bin',LANG:'en_US.UTF-8',HOME:process.env.HOME??'/Users/moss'}
        for(const name of ['FORGE_KNOWLEDGE_OBSIDIAN_ROOT','FORGE_KNOWLEDGE_OBSIDIAN_VAULT_ROOT','FORGE_KNOWLEDGE_GAMERESEARCH_ROOT'])if(process.env[name])env[name]=process.env[name]
        child=this.spawnProcess(command,args,{stdio:['pipe','pipe','pipe'],env})
      }
      catch{resolve({ok:false,code:'UNAVAILABLE',message:'The local knowledge source is unavailable.'});return}
      const finish=(result:KnowledgeResponse)=>{if(settled)return;settled=true;clearTimeout(timer);resolve(result)}
      const timer=setTimeout(()=>{child.kill('SIGKILL');finish({ok:false,code:'TIMEOUT',message:'The local knowledge source timed out.'})},this.timeoutMs);timer.unref?.()
      if(!child.stdout||!child.stderr||!child.stdin){finish({ok:false,code:'UNAVAILABLE',message:'The local knowledge source is unavailable.'});return}
      child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8')
      child.stdout.on('data',(chunk:string)=>{stdout+=chunk;if(Buffer.byteLength(stdout)>this.maxOutputBytes){child.kill('SIGKILL');finish({ok:false,code:'INVALID_RESPONSE',message:'Knowledge response exceeded the size limit.'})}})
      child.stderr.on('data',(chunk:string)=>{stderr+=chunk;if(stderr.length>3000)stderr=stderr.slice(-3000)})
      child.on('error',()=>finish({ok:false,code:'UNAVAILABLE',message:'The local knowledge source is unavailable.'}))
      child.stdin.on('error',()=>finish({ok:false,code:'UNAVAILABLE',message:'The local knowledge source is unavailable.'}))
      child.on('close',code=>{
        if(settled)return
        if(code!==0){finish({ok:false,code:'UNAVAILABLE',message:`The local knowledge source could not be reached${stderr.trim()?` (${stderr.trim().slice(0,240)})`:''}.`});return}
        try{const parsed=JSON.parse(stdout) as {ok?:unknown;code?:unknown;operation?:unknown;documents?:unknown;sources?:unknown};
          if(parsed?.ok===false){
            const rejected=['PATH_NOT_ALLOWED','INVALID_SOURCE','INVALID_OPERATION','INVALID_QUERY','INVALID_LIMIT','INVALID_KIND','INVALID_REQUEST','REQUEST_TOO_LARGE'].includes(String(parsed.code))
            finish({ok:false,code:rejected?'REJECTED':'UNAVAILABLE',message:rejected?'Knowledge request is outside the approved source or path.':'The configured local knowledge source is unavailable.'});return
          }
          if(parsed?.ok!==true||parsed.operation!==request.operation)throw Error('invalid');
          if(request.operation==='status'){
            const sources=parsed.sources as Record<string,Record<string,unknown>>|undefined
            if(!sources||!sources.obsidian||!sources.gameresearch)throw Error('invalid')
            const status=(item:Record<string,unknown>):KnowledgeSourceStatus=>({available:item.available===true,...(['NOT_CONFIGURED','NOT_FOUND','READER_UNAVAILABLE'].includes(String(item.reason))?{reason:item.reason as KnowledgeSourceStatus['reason']}:{}),...(Number.isInteger(item.documentCount)?{documentCount:item.documentCount as number}:{})})
            finish({ok:true,operation:'status',sources:{obsidian:status(sources.obsidian),gameresearch:status(sources.gameresearch)}});return
          }
          if(!Array.isArray(parsed.documents))throw Error('invalid')
          const documents=parsed.documents.slice(0,10).map((doc:Record<string,unknown>)=>({title:safeText(doc.title,240),path:safeText(doc.path,500),source:safeText(doc.source,240),sourceKey:doc.sourceKey==='obsidian'?'obsidian' as const:'gameresearch' as const,updatedAt:typeof doc.updatedAt==='string'?doc.updatedAt:null,...(typeof doc.content==='string'?{content:doc.content.slice(0,9000)}:{}),...(typeof doc.snippet==='string'?{snippet:doc.snippet.slice(0,1200)}:{})}))
          if(documents.some(doc=>!doc.path||!validPath(doc.path)))throw Error('invalid path')
          finish({ok:true,operation:request.operation,documents})
        }catch{finish({ok:false,code:'INVALID_RESPONSE',message:'The local knowledge source returned an invalid response.'})}
      })
      const payload=JSON.stringify(request);child.stdin.end(payload)
    })
  }
}

export function knowledgeTraceSummary(response:KnowledgeResponse){
  if(!response.ok)return{ok:false,code:response.code}
  if(response.operation==='status')return{ok:true,operation:response.operation,sources:response.sources}
  return{ok:true,operation:response.operation,count:response.documents.length,documents:response.documents.map(doc=>({source:doc.source,sourceKey:doc.sourceKey,path:doc.path,updatedAt:doc.updatedAt,contentBytes:doc.content?Buffer.byteLength(doc.content):0,sha256:doc.content?createHash('sha256').update(doc.content).digest('hex'):undefined}))}
}

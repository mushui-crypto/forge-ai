import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'

export type KnowledgeOperation='search'|'read'|'related'
export type KnowledgeRequest={operation:KnowledgeOperation;query?:string;path?:string;kind?:string;limit?:number}
export type KnowledgeDocument={title:string;path:string;content?:string;snippet?:string;source:string;updatedAt:string|null}
export type KnowledgeResponse={ok:true;operation:KnowledgeOperation;documents:KnowledgeDocument[]}|{ok:false;code:'UNAVAILABLE'|'TIMEOUT'|'INVALID_RESPONSE'|'REJECTED';message:string}
type AdapterOptions={host?:string;remoteCommand?:string;timeoutMs?:number;maxOutputBytes?:number;spawnProcess?:typeof spawn}

const fixedRemoteCommand='python3 "/Users/moss/.local/libexec/forge-game-knowledge-bridge.py"'
const validPath=(value:string)=>!value.startsWith('/')&&!value.split('/').some(part=>!part||part==='.'||part==='..'||part.startsWith('.'))
const safeText=(value:unknown,max:number)=>typeof value==='string'?value.slice(0,max):''

export function validateKnowledgeRequest(input:KnowledgeRequest):KnowledgeRequest {
  if(!input||!['search','read','related'].includes(input.operation))throw new Error('REJECTED')
  if(input.operation==='read'){
    if(typeof input.path!=='string'||input.path.length>500||!validPath(input.path)||!input.path.endsWith('.md'))throw new Error('REJECTED')
    return{operation:'read',path:input.path}
  }
  if(typeof input.query!=='string'||!input.query.trim()||input.query.length>240)throw new Error('REJECTED')
  const limit=input.limit??(input.operation==='related'?5:8)
  if(!Number.isInteger(limit)||limit<1||limit>10)throw new Error('REJECTED')
  if(input.kind!==undefined&&(!['理论卡片','验证记录','覆盖度报告','报告','主控'].includes(input.kind)))throw new Error('REJECTED')
  return{operation:input.operation,query:input.query.trim(),limit,...(input.kind?{kind:input.kind}:{})}
}

export class KnowledgeAdapter {
  private readonly host:string
  private readonly remoteCommand:string
  private readonly timeoutMs:number
  private readonly maxOutputBytes:number
  private readonly spawnProcess:typeof spawn
  constructor(options:AdapterOptions={}){
    this.host=options.host??process.env.FORGE_KNOWLEDGE_SSH_HOST??'moss-mac-mini'
    this.remoteCommand=options.remoteCommand??fixedRemoteCommand
    this.timeoutMs=options.timeoutMs??8000;this.maxOutputBytes=options.maxOutputBytes??1_500_000;this.spawnProcess=options.spawnProcess??spawn
    if(this.remoteCommand!==fixedRemoteCommand)throw new Error('Knowledge remote command is fixed.')
  }
  async call(input:KnowledgeRequest):Promise<KnowledgeResponse>{
    let request:KnowledgeRequest
    try{request=validateKnowledgeRequest(input)}catch{return{ok:false,code:'REJECTED',message:'Knowledge request is outside the allowed operation or limits.'}}
    return new Promise(resolve=>{
      let stdout='',stderr='',settled=false
      let child:ReturnType<typeof spawn>
      try{child=this.spawnProcess('ssh',['-T','-o','BatchMode=yes','-o','ConnectTimeout=5','--',this.host,this.remoteCommand],{stdio:['pipe','pipe','pipe'],env:{PATH:process.env.PATH??'/usr/bin:/bin',LANG:'en_US.UTF-8'}})}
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
        try{const parsed=JSON.parse(stdout) as {ok?:unknown;operation?:unknown;documents?:unknown};if(parsed?.ok!==true||parsed.operation!==request.operation||!Array.isArray(parsed.documents))throw Error('invalid');
          const documents=parsed.documents.slice(0,10).map((doc:Record<string,unknown>)=>({title:safeText(doc.title,240),path:safeText(doc.path,500),source:safeText(doc.source,240),updatedAt:typeof doc.updatedAt==='string'?doc.updatedAt:null,...(typeof doc.content==='string'?{content:doc.content.slice(0,9000)}:{}),...(typeof doc.snippet==='string'?{snippet:doc.snippet.slice(0,1200)}:{})}))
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
  return{ok:true,operation:response.operation,count:response.documents.length,documents:response.documents.map(doc=>({path:doc.path,updatedAt:doc.updatedAt,contentBytes:doc.content?Buffer.byteLength(doc.content):0,sha256:doc.content?createHash('sha256').update(doc.content).digest('hex'):undefined}))}
}

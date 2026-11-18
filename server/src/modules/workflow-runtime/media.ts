import {spawn,execFile} from 'node:child_process'
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {NodeExecutionError} from './executor.ts'
import {mediaAdmission} from './media-admission.ts'
import {createDecoderIsolation} from './media-isolation.ts'

export async function decoderHasExited(pid:number,readStatus=(file:string)=>readFile(file,'utf8')):Promise<boolean>{
  try{
    const status=await readStatus(`/proc/${pid}/status`)
    return /^State:[ \t]+[ZXx]\b/m.test(status)
  }catch(error){
    // Linux can return ESRCH when the proc entry disappears after it is opened.
    return ['ENOENT','ESRCH'].includes((error as NodeJS.ErrnoException).code??'')
  }
}

/** Hard native-memory isolation is mandatory; monitoring failure also fails closed. */
export async function decodeOutputImage(bytes:Uint8Array,signal?:AbortSignal,thumbnail=false,allowWebP=false):Promise<{width:number;height:number;mediaType:string;thumbnail?:string}>{
  if(!bytes.byteLength||bytes.byteLength>50*1024*1024)throw new NodeExecutionError('output_validation')
  const png=bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71
  const jpeg=bytes[0]===255&&bytes[1]===216&&bytes[2]===255
  const webp=allowWebP&&Buffer.from(bytes.subarray(0,4)).toString('ascii')==='RIFF'&&
    Buffer.from(bytes.subarray(8,12)).toString('ascii')==='WEBP'
  if(!png&&!jpeg&&!webp)throw new NodeExecutionError('output_validation')
  const release=await mediaAdmission.acquire(signal)
  let isolation:Awaited<ReturnType<typeof createDecoderIsolation>>|undefined
  try{
    isolation=await createDecoderIsolation()
    return await new Promise((resolve,reject)=>{
      const child=spawn(process.execPath,['--max-old-space-size=128',fileURLToPath(new URL('./image-decode.mjs',import.meta.url)),...(thumbnail?['--thumbnail']:[]),...(webp?['--webp-input']:[])],{stdio:['pipe','pipe','ignore']})
      let text='',error:NodeExecutionError|undefined,busy=false,monitor:ReturnType<typeof setInterval>|undefined
      const fail=(kind:'output_validation'|'executor_unavailable'|'cancelled')=>{error??=new NodeExecutionError(kind);child.kill('SIGKILL')}
      const abort=()=>fail('cancelled')
      const timeout=setTimeout(()=>fail('output_validation'),10000)
      const probe=(allowExit=false)=>new Promise<void>((ok,no)=>{
        const pid=child.pid
        if(!pid)return no(Error('No decoder process'))
        execFile('ps',['-o','rss=','-p',String(pid)],{timeout:500},async(err,out)=>{
          const sample=out.trim(),rss=Number(sample)
          // ps can see a zombie or a reaped PID before Node delivers the exit event.
          if(allowExit&&((!err&&sample==='0')||(err?.code===1&&!sample))&&await decoderHasExited(pid))return ok()
          if(err||!Number.isFinite(rss)||rss<=0)return no(Error('Memory monitor unavailable'))
          if(rss>256*1024)return no(Error('Memory budget exceeded'))
          ok()
        })
      })
      const cleanup=()=>{clearTimeout(timeout);clearInterval(monitor);signal?.removeEventListener('abort',abort)}
      child.stdout.on('data',chunk=>{text+=chunk;if(text.length>(thumbnail?65536:1024))fail('output_validation')})
      child.stdin.on('error',()=>{})
      child.once('error',()=>{cleanup();reject(new NodeExecutionError('executor_unavailable'))})
      child.once('close',code=>{cleanup();try{if(error)throw error;if(code!==0)throw new NodeExecutionError('output_validation');const m=JSON.parse(text);if(m.mediaType!==(png?'image/png':webp?'image/webp':'image/jpeg'))throw new NodeExecutionError('output_validation');resolve(m)}catch(e){reject(e instanceof NodeExecutionError?e:new NodeExecutionError('output_validation'))}})
      signal?.addEventListener('abort',abort,{once:true})
      void (async()=>{
        try{
          if(signal?.aborted)return abort()
          await isolation!.attach(child.pid!)
          await probe() // Untrusted input is withheld until isolation and monitoring both work.
          if(error)return
          monitor=setInterval(()=>{if(busy)return;busy=true;void probe(true).catch(()=>{if(child.exitCode===null&&child.signalCode===null)fail('executor_unavailable')}).finally(()=>{busy=false})},25)
          child.stdin.end(bytes)
        }catch{fail('executor_unavailable')}
      })()
    })
  }finally{try{await isolation?.close()}finally{release()}}
}

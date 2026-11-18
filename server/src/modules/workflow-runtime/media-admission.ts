import {NodeExecutionError} from './executor.ts'

/** Admission happens before dispatch so queue pressure cannot discard an Executor response. */
export class MediaAdmission {
  private active=0
  private readonly waiting:Array<()=>void>=[]
  readonly concurrency:number
  readonly queueLimit:number
  readonly waitMs:number|null
  constructor(concurrency=2,queueLimit=8,waitMs:number|null=30000){
    if(!Number.isInteger(concurrency)||concurrency<1||concurrency>2||!Number.isInteger(queueLimit)||queueLimit<0||queueLimit>64||waitMs!==null&&(!Number.isFinite(waitMs)||waitMs<1||waitMs>30000))throw Error('Invalid media admission limits')
    this.concurrency=concurrency;this.queueLimit=queueLimit;this.waitMs=waitMs
  }
  async acquire(signal?:AbortSignal):Promise<()=>void>{
    if(this.waitMs===null&&!signal)throw Error('An abort signal is required for untimed admission')
    if(signal?.aborted)throw new NodeExecutionError('cancelled')
    if(this.active>=this.concurrency){
      if(this.waiting.length>=this.queueLimit)throw new NodeExecutionError('transient')
      await new Promise<void>((resolve,reject)=>{
        let done=false
        const finish=(error?:NodeExecutionError)=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);const i=this.waiting.indexOf(wake);if(i>=0)this.waiting.splice(i,1);if(error)reject(error);else resolve()}
        const wake=()=>{this.active++;finish()}
        const abort=()=>finish(new NodeExecutionError('cancelled'))
        const timer=this.waitMs===null?undefined:setTimeout(()=>finish(new NodeExecutionError('transient')),this.waitMs)
        this.waiting.push(wake);signal?.addEventListener('abort',abort,{once:true})
      })
    }else this.active++
    let released=false
    return()=>{if(released)return;released=true;this.active--;this.waiting[0]?.()}
  }
}
export const mediaAdmission=new MediaAdmission()

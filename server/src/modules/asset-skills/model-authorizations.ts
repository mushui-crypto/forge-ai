import {randomUUID} from 'node:crypto'
import {ModelProviderError,isModelOutcomeUnknown} from '../agent-runtime/tokenbox-adapter.ts'

type Metadata={requestId:string|null;usage:unknown}
export type SkillModelEvent={id:string;kind:'vision'|'image';model:string;maxOutputTokens:number;
  status:'pending'|'failed'|'outcome_unknown'|'succeeded';requestId?:string|null;usage?:unknown}

// The API acknowledges a reservation before dispatch, and persists the outcome before the next step.
export class SkillModelAuthorizations {
  private readonly waiting=new Map<string,{event:SkillModelEvent;ack:()=>void}>()
  get events(){return [...this.waiting.values()].map(entry=>entry.event)}
  acknowledge(id:string,status:string){
    const entry=this.waiting.get(id)
    if(entry?.event.status===status)entry.ack()
  }
  private exchange(event:SkillModelEvent,signal:AbortSignal){
    signal.throwIfAborted()
    return new Promise<void>((resolve,reject)=>{
      const cleanup=()=>{signal.removeEventListener('abort',abort);this.waiting.delete(event.id)}
      const abort=()=>{cleanup();reject(signal.reason)}
      this.waiting.set(event.id,{event,ack:()=>{cleanup();resolve()}})
      signal.addEventListener('abort',abort,{once:true})
    })
  }
  async call<T extends Metadata>(kind:SkillModelEvent['kind'],model:string,maxOutputTokens:number,signal:AbortSignal,dispatch:()=>Promise<T>){
    const event:SkillModelEvent={id:randomUUID(),kind,model,maxOutputTokens,status:'pending'}
    await this.exchange(event,signal)
    signal.throwIfAborted()
    let result:T
    try{result=await dispatch()}catch(error){
      await this.exchange({...event,status:isModelOutcomeUnknown(error)?'outcome_unknown':'failed',
        requestId:error instanceof ModelProviderError?error.requestId:null,usage:error instanceof ModelProviderError?error.usage:null},signal)
      throw error
    }
    await this.exchange({...event,status:'succeeded',requestId:result.requestId,usage:result.usage},signal)
    return result
  }
}

import {createConnection} from 'node:net'
import {isAbsolute} from 'node:path'
import {StorageError} from '../storage/service.ts'

export const PROMOTION_MEDIA_MAX_BYTES=50*1024*1024
export const PROMOTION_WORKER_PROTOCOL='forge-media-promotion-v1'
export type PromotionMediaIdentity={
  taskId:string; sourceDigest:string; sha256:string; byteLength:number; mediaType:'image/png'|'image/jpeg'
}
export type PromotionMediaResult={width:number;height:number;mediaType:PromotionMediaIdentity['mediaType']}

export function verifyPromotionMedia(identity:PromotionMediaIdentity,bytes:Uint8Array):Promise<PromotionMediaResult>{
  const path=process.env.FORGE_PROMOTION_WORKER_SOCKET
  if(process.platform!=='linux'||!path||!isAbsolute(path))return Promise.reject(unavailable())
  return new Promise((resolve,reject)=>{
    const socket=createConnection({path})
    let response=Buffer.alloc(0),settled=false
    const timeout=setTimeout(()=>finish(new StorageError(503,'MEDIA_WORKER_TIMEOUT','Media verification timed out.')),32000)
    const finish=(error?:Error,decoded?:PromotionMediaResult)=>{
      if(settled)return
      settled=true
      clearTimeout(timeout)
      socket.destroy()
      if(error)reject(error)
      else resolve(decoded!)
    }
    socket.once('connect',()=>{
      socket.write(JSON.stringify({protocol:PROMOTION_WORKER_PROTOCOL,...identity})+'\n')
      socket.write(bytes)
    })
    socket.once('error',()=>finish(unavailable()))
    socket.once('end',()=>finish(unavailable()))
    socket.on('data',chunk=>{
      if(response.length+chunk.length>2048)return finish(unavailable())
      response=Buffer.concat([response,chunk])
      const end=response.indexOf(10)
      if(end===-1)return
      try{
        if(end!==response.length-1)throw Error()
        const value=JSON.parse(response.subarray(0,end).toString())
        if(value.protocol!==PROMOTION_WORKER_PROTOCOL||value.taskId!==identity.taskId||value.sourceDigest!==identity.sourceDigest
          ||value.sha256!==identity.sha256||value.byteLength!==identity.byteLength||value.mediaType!==identity.mediaType)throw Error()
        if(value.status==='rejected')return finish(new StorageError(422,'MEDIA_WORKER_REJECTED','Media verification rejected this image.'))
        if(value.status==='timeout')return finish(new StorageError(503,'MEDIA_WORKER_TIMEOUT','Media verification timed out.'))
        if(value.status==='quarantined')return finish(new StorageError(503,'MEDIA_WORKER_QUARANTINED','Media verification is isolated pending recovery.'))
        if(value.status!=='verified'||!Number.isInteger(value.width)||!Number.isInteger(value.height)
          ||value.width<1||value.height<1||Math.max(value.width,value.height)>16384||value.width*value.height>40000000)throw Error()
        finish(undefined,{width:value.width,height:value.height,mediaType:value.mediaType})
      }catch{finish(unavailable())}
    })
  })
}

function unavailable(){return new StorageError(503,'MEDIA_WORKER_UNAVAILABLE','The isolated media verifier is unavailable.')}

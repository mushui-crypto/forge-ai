export type UploadPhase='sending'|'finishing'|'cancelling'
type ActiveUpload={phase:UploadPhase;request?:XMLHttpRequest}
export type UploadOptions={
  file:File|null;id:string;epoch:number;currentEpoch:()=>number
  storage:`/api/v1/${string}`;route:(id:string)=>`/api/v1/${string}`
  post:<T=unknown>(route:`/api/v1/${string}`,body:object)=>Promise<T>
  remove:(route:`/api/v1/${string}`,body:object)=>Promise<unknown>
  clear:()=>void;reload:()=>Promise<void>;busy:(value:boolean)=>void
  error:(value:string)=>void;progress:(value:number)=>void
  phase:(value:UploadPhase|null)=>void;remember:(id:string)=>void
}
/** One in-memory owner for upload, cancellation and completion recovery. */
export function createUploadController(){
  let active:ActiveUpload|null=null
  async function uploadMaterial(options:UploadOptions){
    const {file:uploadFile,id:uploadId,epoch,currentEpoch,route:uploadRoute,storage,post:postRequest,remove,clear:clearUpload,reload:loadTab,busy:setBusy,error:setError,progress:setUploadProgress,phase:setUploadPhase,remember:setUploadId}=options
    if(!uploadFile||active)return
    const operation:ActiveUpload={phase:uploadId?'finishing':'sending'}
    active=operation
    const changePhase=(phase:UploadPhase)=>{operation.phase=phase;setUploadPhase(phase)}
    const cancelled=()=>operation.phase==='cancelling'
    const current=()=>epoch===currentEpoch()
    let id=uploadId
    setBusy(true);setError('');setUploadProgress(0)
    setUploadPhase(operation.phase)
    try{
      type Ticket={uploadUrl:string;headers:Record<string,string>}
      let ticket:Ticket
      if(id){
        try{
          await postRequest(`${uploadRoute(id)}/complete`,{})
          if(current()){clearUpload();await loadTab()}
          return
        }catch{
          if(!current())return
          changePhase('sending')
          ticket=await postRequest<Ticket>(`${uploadRoute(id)}/retry`,{})
        }
      }else{
        const session=await postRequest<Ticket&{uploadId:string}>(storage,
          {fileName:uploadFile.name,mediaType:uploadFile.type,sizeBytes:uploadFile.size})
        id=session.uploadId
        ticket=session
      }
      if(cancelled())return
      if(!current())return
      setUploadId(id)
      await new Promise<void>((resolve,reject)=>{
        const request=new XMLHttpRequest()
        operation.request=request
        request.open('PUT',ticket.uploadUrl)
        for(const [key,value] of Object.entries(ticket.headers))request.setRequestHeader(key,value)
        request.upload.onprogress=event=>{if(current()&&event.lengthComputable)setUploadProgress(Math.round(event.loaded/event.total*100))}
        request.onload=()=>request.status>=200&&request.status<300?resolve():reject(new Error(`对象存储上传失败 (${request.status})`))
        request.onerror=()=>reject(new Error('网络中断，上传未完成。'))
        request.onabort=()=>reject(new Error('上传已取消。'))
        request.send(uploadFile)
      })
      if(cancelled()||!current())return
      changePhase('finishing')
      await postRequest(`${uploadRoute(id)}/complete`,{})
      if(current()){clearUpload();await loadTab()}
    }catch(reason){
      if(current()&&!cancelled())setError(reason instanceof Error?reason.message:'上传失败，可保留文件后重试。')
    }finally{
      if(cancelled()){
        try{
          if(id)await remove(uploadRoute(id),{})
          if(current()){clearUpload();await loadTab()}
        }catch{
          if(current()){setUploadId(id);setError('取消请求未完成，可从未完成上传列表重试。')}
        }
      }
      if(active===operation){
        active=null
        setUploadPhase(null)
      }
      if(current())setBusy(false)
    }
  }
  async function cancelUpload(options:UploadOptions,id:string){
    const {id:uploadId,epoch,currentEpoch,route:uploadRoute,remove,clear:clearUpload,reload:loadTab,busy:setBusy,error:setError,phase:setUploadPhase}=options
    const operation=active
    if(operation){
      if(operation.phase!=='sending')return
      operation.phase='cancelling'
      setUploadPhase('cancelling')
      operation.request?.abort()
      return
    }
    if(!id){clearUpload();return}
    const cancellation:ActiveUpload={phase:'cancelling'}
    active=cancellation
    setUploadPhase('cancelling')
    setBusy(true);setError('')
    try{
      await remove(uploadRoute(id),{})
      if(epoch!==currentEpoch())return
      if(id===uploadId)clearUpload()
      await loadTab()
    }catch{
      if(epoch===currentEpoch())setError('取消请求未完成，可从未完成上传列表重试。')
    }finally{
      if(active===cancellation){active=null;setUploadPhase(null)}
      if(epoch===currentEpoch())setBusy(false)
    }
  }
  async function complete(options:UploadOptions,id:string){
    if(active)return
    const operation:ActiveUpload={phase:'finishing'}
    active=operation
    const current=()=>options.epoch===options.currentEpoch()
    options.busy(true);options.error('');options.phase('finishing')
    try{
      await options.post(`${options.route(id)}/complete`,{})
      if(current())await options.reload()
    }catch(reason){
      if(current())options.error(reason instanceof Error?reason.message:'请重新选择原文件后重试。')
    }finally{
      if(active===operation){active=null;options.phase(null)}
      if(current())options.busy(false)
    }
  }
  return {upload:uploadMaterial,cancel:cancelUpload,complete}
}

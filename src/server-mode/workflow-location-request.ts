/** Wait for measured node bounds; abort removes both pending animation frames. */
export function deferWorkflowLocation(signal:AbortSignal,locate:()=>void,frame:{request:(callback:FrameRequestCallback)=>number;cancel:(id:number)=>void}={request:callback=>requestAnimationFrame(callback),cancel:id=>cancelAnimationFrame(id)}){
  let first:number|undefined,second:number|undefined
  const cancel=()=>{if(first!==undefined)frame.cancel(first);if(second!==undefined)frame.cancel(second)}
  if(signal.aborted)return cancel
  signal.addEventListener('abort',cancel,{once:true})
  first=frame.request(()=>{first=undefined;if(!signal.aborted)second=frame.request(()=>{
    second=undefined;signal.removeEventListener('abort',cancel);if(!signal.aborted)locate()
  })})
  return ()=>{signal.removeEventListener('abort',cancel);cancel()}
}

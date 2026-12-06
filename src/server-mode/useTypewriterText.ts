import {useLayoutEffect,useState} from 'react'

export function useTypewriterText(target:string,live:boolean){
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)')
  const [shown,setShown]=useState(live&&!reduced.matches?'':target)
  useLayoutEffect(()=>{
    if(!live||reduced.matches){setShown(target);return}
    const points=Array.from(target)
    let cursor=target.startsWith(shown)?Array.from(shown).length:0
    if(cursor===points.length)return
    let frame=0,last=performance.now()
    const deadline=last+750
    function tick(now:number){
      const backlog=points.length-cursor
      const speed=Math.max(135,Math.min(1100,135+backlog*6.5),1000*backlog/Math.max(1,deadline-last))
      cursor=Math.min(points.length,cursor+(now-last)*speed/1000)
      last=now
      setShown(points.slice(0,Math.floor(cursor)).join(''))
      if(cursor<points.length)frame=requestAnimationFrame(tick)
    }
    const motionChanged=()=>{if(reduced.matches){cancelAnimationFrame(frame);setShown(target)}}
    reduced.addEventListener('change',motionChanged)
    frame=requestAnimationFrame(tick)
    return ()=>{cancelAnimationFrame(frame);reduced.removeEventListener('change',motionChanged)}
    // Resume from the displayed prefix only when the canonical target changes.
  },[target,live])
  return live&&!reduced.matches&&target.startsWith(shown)?shown:live&&!reduced.matches?'':target
}

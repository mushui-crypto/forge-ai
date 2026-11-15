type Box = {x:number;y:number;width:number;height:number}

export function normalizeRotation(degrees:number):number {
 return (Math.abs(degrees)>360?degrees%360:degrees)||0
}

export function transformLayer(
 layer:Box&{rotation?:number;flippedX?:boolean;flippedY?:boolean},
 pivot:{x:number;y:number},
 transform:{turn:number}|{flip:'x'|'y'},
) {
 const x=layer.x+layer.width/2-pivot.x,y=layer.y+layer.height/2-pivot.y
 const rotation=layer.rotation??0
 if('flip' in transform){
  const horizontal=transform.flip==='x'
  return {
   x:horizontal?layer.x-2*x:layer.x,y:horizontal?layer.y:layer.y-2*y,
   rotation:normalizeRotation(-rotation),
   flippedX:horizontal?!layer.flippedX:layer.flippedX,
   flippedY:horizontal?layer.flippedY:!layer.flippedY,
  }
 }
 const angle=transform.turn*Math.PI/180
 const cos=Math.cos(angle),sin=Math.sin(angle)
 return {
  x:layer.x+x*(cos-1)-y*sin,y:layer.y+x*sin+y*(cos-1),
  rotation:normalizeRotation(rotation+transform.turn),
 }
}

export function visualBounds(item:Box&{rotation?:number}):Box {
 if(!item.rotation)return item
 const angle=item.rotation*Math.PI/180
 const width=Math.abs(Math.cos(angle))*item.width+Math.abs(Math.sin(angle))*item.height
 const height=Math.abs(Math.sin(angle))*item.width+Math.abs(Math.cos(angle))*item.height
 return {x:item.x+(item.width-width)/2,y:item.y+(item.height-height)/2,width,height}
}

export function selectionBounds(items:Box[]):Box|null {
 if(!items.length)return null
 let x=Infinity,y=Infinity,right=-Infinity,bottom=-Infinity
 for(const item of items){
  x=Math.min(x,item.x);y=Math.min(y,item.y)
  right=Math.max(right,item.x+item.width);bottom=Math.max(bottom,item.y+item.height)
 }
 return {x,y,width:right-x,height:bottom-y}
}

export type Arrangement='left'|'center'|'right'|'top'|'middle'|'bottom'|'space-x'|'space-y'
export function arrangeSelection<T extends Box&{rotation?:number}>(items:T[],action:Arrangement):T[]{
 const visuals=items.map(visualBounds)
 const arranged=arrangeBoxes(visuals,action)
 return items.map((item,index)=>({...item,x:item.x+arranged[index].x-visuals[index].x,y:item.y+arranged[index].y-visuals[index].y}))
}

function arrangeBoxes<T extends Box>(items:T[],action:Arrangement):T[]{
 const bounds=selectionBounds(items)
 if(!bounds||items.length<2)return items
 if(action==='space-x'||action==='space-y'){
  if(items.length<3)return items
  const axis=action==='space-x'?'x':'y',size=axis==='x'?'width':'height'
  const ordered=[...items].sort((a,b)=>a[axis]-b[axis])
  const end=ordered.at(-1)!
  const gap=(end[axis]+end[size]-ordered[0][axis]-ordered.reduce((total,item)=>total+item[size],0))/(items.length-1)
  let cursor=ordered[0][axis]
  const positions=new Map(ordered.map(item=>{const position=cursor;cursor+=item[size]+gap;return [item,position]}))
  return items.map(item=>({...item,[axis]:Math.round(positions.get(item)!)}))
 }
 return items.map(item=>{
  switch(action){
   case 'left':return {...item,x:bounds.x}
   case 'center':return {...item,x:Math.round(bounds.x+(bounds.width-item.width)/2)}
   case 'right':return {...item,x:bounds.x+bounds.width-item.width}
   case 'top':return {...item,y:bounds.y}
   case 'middle':return {...item,y:Math.round(bounds.y+(bounds.height-item.height)/2)}
   case 'bottom':return {...item,y:bounds.y+bounds.height-item.height}
  }
 })
}

export function snapAxis(moving:number[],targets:number[],threshold:number){
 let offset=0,guide:number|undefined,distance=threshold
 for(const a of moving)for(const b of targets){
  if(Math.abs(b-a)<=distance){distance=Math.abs(b-a);offset=b-a;guide=b}
 }
 return {offset,guide}
}

export type SpacingGuide = {
 axis:'x'|'y'
 cross:number
 gap:number
 segments:[number,number][]
}

export function snapSpacing(moving:Box,targets:Box[],axis:SpacingGuide['axis'],threshold:number){
 const size=axis==='x'?'width':'height'
 const crossAxis=axis==='x'?'y':'x'
 const crossSize=axis==='x'?'height':'width'
 const start=moving[axis],length=moving[size]
 const lane=targets.filter(box=>box[crossAxis]<moving[crossAxis]+moving[crossSize]&&
  box[crossAxis]+box[crossSize]>moving[crossAxis]).sort((a,b)=>a[axis]-b[axis])
 let best:{offset:number;guide:SpacingGuide}|undefined
 for(let i=0;i<lane.length-1;i++){
  const first=lane[i],second=lane[i+1]
  const firstEnd=first[axis]+first[size],secondStart=second[axis]
  const gap=secondStart-firstEnd
  if(gap<=0)continue
  const crossStart=Math.max(moving[crossAxis],first[crossAxis],second[crossAxis])
  const crossEnd=Math.min(moving[crossAxis]+moving[crossSize],first[crossAxis]+first[crossSize],second[crossAxis]+second[crossSize])
  if(crossEnd<=crossStart)continue
  const outer=[
   {position:first[axis]-gap-length,before:true},
   {position:secondStart+second[size]+gap,before:false},
  ]
  const consider=(position:number,distance:number,segments:[number,number][])=>{
   const offset=position-start
   if(Math.abs(offset)>threshold||(best&&Math.abs(offset)>=Math.abs(best.offset)))return
   best={offset,guide:{axis,cross:(crossStart+crossEnd)/2,gap:distance,segments}}
  }
  const middleGap=(gap-length)/2
  if(middleGap>0){
   const position=firstEnd+middleGap
   consider(position,middleGap,[[firstEnd,position],[position+length,secondStart]])
  }
  for(const {position,before} of outer){
   if(Math.abs(position-start)>threshold)continue
   const from=before?position:secondStart+second[size]
   const to=before?first[axis]:position+length
   if(lane.some(box=>box!==first&&box!==second&&box[axis]<to&&box[axis]+box[size]>from))continue
   const added:[number,number]=before?[position+length,first[axis]]:[secondStart+second[size],position]
   consider(position,gap,before?[added,[firstEnd,secondStart]]:[[firstEnd,secondStart],added])
  }
 }
 return best
}

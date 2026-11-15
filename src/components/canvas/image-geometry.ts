import type { ImageCrop } from '@/presentation/canvas-mapper'

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const snapToEdge = (value:number, edge:number, distance:number) =>
 Math.abs(value-edge)<=distance?edge:value
const snapBetween = (value:number, min:number, max:number, distance:number) => {
 const nearest=value-min<max-value?min:max
 return Math.abs(nearest-value)<=distance?nearest:clamp(value,min,max)
}


export function imagePlacement(width: number, height: number, aspect: number, crop?: ImageCrop) {
 const imageHeight = Math.max(width / (aspect * (crop?.width ?? 1)), height / (crop?.height ?? 1))
 const imageWidth = imageHeight * aspect
 const centerX = crop ? crop.x + crop.width / 2 : .5
 const centerY = crop ? crop.y + crop.height / 2 : .5
 return {
  x: clamp(width / 2 - imageWidth * centerX, width - imageWidth, 0),
  y: clamp(height / 2 - imageHeight * centerY, height - imageHeight, 0),
  width: imageWidth, height: imageHeight,
 }
}

export function resizeImageFrame(
 frame: {width:number;height:number}, direction: {x:number;y:number},
 dx: number, dy: number, proportional: boolean,
) {
 let width = Math.max(1, frame.width + dx * direction.x)
 let height = Math.max(1, frame.height + dy * direction.y)
 if (proportional && frame.width > 0 && frame.height > 0) {
  const sx = width / frame.width, sy = height / frame.height
  const factor = direction.y === 0 ? sx : direction.x === 0 ? sy : Math.abs(sx - 1) >= Math.abs(sy - 1) ? sx : sy
  const scale = Math.max(factor, 1 / frame.width, 1 / frame.height)
  width = frame.width * scale
  height = frame.height * scale
 }
 return { x:(frame.width-width)*(1-direction.x)/2, y:(frame.height-height)*(1-direction.y)/2, width, height }
}

export function cropImageEdge(
 frame: {width:number;height:number}, direction: {x:number;y:number},
 dx:number,dy:number,aspect:number,crop?:ImageCrop,snap=0,
) {
 const image = imagePlacement(frame.width,frame.height,aspect,crop)
 const proposed=resizeImageFrame(frame,direction,dx,dy,false)
 const right=proposed.x+proposed.width,bottom=proposed.y+proposed.height
 const left=direction.x<0?snapToEdge(proposed.x,image.x,snap):proposed.x
 const top=direction.y<0?snapToEdge(proposed.y,image.y,snap):proposed.y
 const width=Math.max(1,(direction.x>0?snapToEdge(right,image.x+image.width,snap):right)-left)
 const height=Math.max(1,(direction.y>0?snapToEdge(bottom,image.y+image.height,snap):bottom)-top)
 const size={width,height}
 // Keep the same pixels under the frame until the expanded edge reaches the source.
 const scale=Math.max(1,width/image.width,height/image.height)
 const imageWidth=image.width*scale,imageHeight=image.height*scale
 const anchorX=(frame.width/2-image.x)/image.width
 const anchorY=(frame.height/2-image.y)/image.height
 return {x:left,y:top,...size,imageCrop:cropFromPlacement(size,{
  x:frame.width/2-left-anchorX*imageWidth,
  y:frame.height/2-top-anchorY*imageHeight,
  width:imageWidth,height:imageHeight,
 },aspect)}
}

export function cropFromPlacement(frame:{width:number;height:number}, image:ReturnType<typeof imagePlacement>, aspect:number,snap=0):ImageCrop {
 const x=snapBetween(image.x,frame.width-image.width,0,snap)
 const y=snapBetween(image.y,frame.height-image.height,0,snap)
 return {x:-x/image.width,y:-y/image.height,width:frame.width/image.width,height:frame.height/image.height,aspect}
}
